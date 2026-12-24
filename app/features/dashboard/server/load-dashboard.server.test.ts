import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Permission } from '~/shared/types/permission'

vi.mock('~/shared/infra/logger.server', () => ({
  default: { error: vi.fn() },
  createLogger: () => ({ warn: vi.fn() }),
}))
vi.mock('./dashboard.server', () => ({
  getUserTerritories: vi.fn(),
  getBoardDocuments: vi.fn(),
  getUpcomingAbsences: vi.fn(),
  getConflictingAssignments: vi.fn(),
}))
vi.mock('./get-upcoming-assignments.server', () => ({ getUpcomingAssignments: vi.fn() }))
vi.mock('./get-imminent-assignments.server', () => ({ getImminentAssignments: vi.fn() }))
vi.mock('./get-responsible-conflicts.server', () => ({ getResponsibleConflicts: vi.fn() }))
vi.mock('./get-at-risk-pioneers.server', () => ({ getAtRiskPioneers: vi.fn() }))
vi.mock('./get-management-metrics.server', () => ({ getManagementMetrics: vi.fn() }))
vi.mock('./get-onboarding-progress.server', () => ({ getOnboardingProgress: vi.fn() }))
vi.mock('./next-meeting-for-viewer.server', () => ({ nextMeetingForViewer: vi.fn() }))
vi.mock('./get-open-parts.server', () => ({ getOpenParts: vi.fn(), programmeResponsibleRoleIds: vi.fn() }))
vi.mock('./get-report-progress.server', () => ({ getReportProgress: vi.fn() }))
vi.mock('./get-roll-changes.server', () => ({ getRollChanges: vi.fn() }))
vi.mock('./get-territory-trend.server', () => ({ getTerritoryTrend: vi.fn() }))
vi.mock('./has-held-territory.server', () => ({ hasHeldTerritory: vi.fn() }))
vi.mock('./has-calendar-feed.server', () => ({ hasCalendarFeed: vi.fn() }))
vi.mock('~/features/publishers/server/groups.server', () => ({ getGroup: vi.fn() }))
vi.mock('~/shared/auth/permissions.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/permissions.server')>()),
  resolveEffectiveRoleIds: vi.fn(),
}))
vi.mock('~/features/attendance/index.server', () => ({ listMeetingsUnderWay: vi.fn() }))
vi.mock('~/features/events/server/event-visibility.server', () => ({
  eventViewer: vi.fn(),
}))
vi.mock('~/features/events/server/schedule-rights.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/features/events/server/schedule-rights.server')>()),
  responsibleKindIds: vi.fn(),
}))

const { loadDashboard } = await import('./load-dashboard.server')
const dashboard = await import('./dashboard.server')
const { getUpcomingAssignments } = await import('./get-upcoming-assignments.server')
const { getImminentAssignments } = await import('./get-imminent-assignments.server')
const { getManagementMetrics } = await import('./get-management-metrics.server')
const { getOnboardingProgress } = await import('./get-onboarding-progress.server')
const { nextMeetingForViewer } = await import('./next-meeting-for-viewer.server')
const { getOpenParts, programmeResponsibleRoleIds } = await import('./get-open-parts.server')
const { getReportProgress } = await import('./get-report-progress.server')
const { getAtRiskPioneers } = await import('./get-at-risk-pioneers.server')
const { getRollChanges } = await import('./get-roll-changes.server')
const { getTerritoryTrend } = await import('./get-territory-trend.server')
const { hasHeldTerritory } = await import('./has-held-territory.server')
const { hasCalendarFeed } = await import('./has-calendar-feed.server')
const { getGroup } = await import('~/features/publishers/server/groups.server')
const { resolveEffectiveRoleIds } = await import('~/shared/auth/permissions.server')
const { listMeetingsUnderWay } = await import('~/features/attendance/index.server')
const { responsibleKindIds } = await import('~/features/events/server/schedule-rights.server')
const { eventViewer } = await import('~/features/events/server/event-visibility.server')

/**
 * A transaction as Postgres keeps one: a statement that fails aborts it, and every later one fails (25P02) until a
 * ROLLBACK TO a savepoint made before; a savepoint can't be made on an aborted one, and naming one it doesn't have
 * (3B001, as overlapping savepoints end) aborts it.
 */
const tx = {
  aborted: false,
  savepoints: [] as string[],
  reset() {
    this.aborted = false
    this.savepoints = []
  },
  $executeRawUnsafe(sql: string) {
    const name = sql.split(' ').at(-1) as string
    if (sql.startsWith('SAVEPOINT ')) {
      if (this.aborted) return Promise.reject(new Error('25P02: current transaction is aborted'))
      this.savepoints.push(name)
    } else if (sql.startsWith('ROLLBACK TO SAVEPOINT ') || sql.startsWith('RELEASE SAVEPOINT ')) {
      const at = this.savepoints.lastIndexOf(name)
      if (at === -1) {
        this.aborted = true
        return Promise.reject(new Error(`3B001: savepoint "${name}" does not exist`))
      }
      if (sql.startsWith('RELEASE ')) {
        if (this.aborted) return Promise.reject(new Error('25P02: current transaction is aborted'))
        this.savepoints = this.savepoints.slice(0, at)
      } else {
        this.aborted = false
        this.savepoints = this.savepoints.slice(0, at + 1)
      }
    }
    return Promise.resolve(0)
  },
  /** A widget's query: its value, or 25P02 on an aborted transaction. */
  query<T>(value: T): Promise<T> {
    return this.aborted ? Promise.reject(new Error('25P02: current transaction is aborted')) : Promise.resolve(value)
  },
  /** A widget's query that fails, aborting the transaction. */
  fail(): Promise<never> {
    this.aborted = true
    return Promise.reject(new Error('42P01: relation does not exist'))
  },
}
const db = tx as never
const congregation = { id: 1, timezone: 'Europe/Paris' }

type Member = {
  id: number
  firstname: string | null
  publisherGroupId: number | null
  responsibleFor: { id: number } | null
  deputyFor: { id: number } | null
}

function account(member: Partial<Member> | null = {}, overrides: Record<string, unknown> = {}) {
  return {
    id: 3,
    firstname: null,
    twoFactorEnabledAt: null,
    onboardingDismissedAt: null,
    member:
      member == null
        ? null
        : { id: 42, firstname: 'Karine', publisherGroupId: 7, responsibleFor: null, deputyFor: null, ...member },
    ...overrides,
  }
}

function load(permissions: Permission[], acc = account()) {
  return loadDashboard(db, { account: acc, permissions: new Set(permissions), congregation })
}

beforeEach(() => {
  vi.resetAllMocks()
  tx.reset()
  vi.mocked(dashboard.getUserTerritories).mockResolvedValue([] as never)
  vi.mocked(dashboard.getBoardDocuments).mockResolvedValue({ recent: [], unread: 0 })
  vi.mocked(dashboard.getUpcomingAbsences).mockResolvedValue({ upcoming: [], shouldNudge: false } as never)
  vi.mocked(dashboard.getConflictingAssignments).mockResolvedValue(null as never)
  vi.mocked(getUpcomingAssignments).mockResolvedValue([])
  vi.mocked(getImminentAssignments).mockResolvedValue({ part: null, service: null })
  vi.mocked(nextMeetingForViewer).mockResolvedValue(null)
  vi.mocked(hasHeldTerritory).mockResolvedValue(false)
  vi.mocked(hasCalendarFeed).mockResolvedValue(true)
  vi.mocked(eventViewer).mockResolvedValue({ prepares: true } as never)
})

describe('loadDashboard', () => {
  // The widgets share one transaction: one whose query fails must cost its own block only, never the next ones' (each
  // runs in a savepoint of its own, one at a time), where every later query would fail with 25P02 (#712 review).
  it('shows the other blocks when one block’s query fails', async () => {
    const meeting = { eventId: 9 }
    vi.mocked(dashboard.getUserTerritories).mockImplementation(() => tx.fail())
    vi.mocked(nextMeetingForViewer).mockImplementation(() => tx.query(meeting) as never)
    vi.mocked(hasCalendarFeed).mockImplementation(() => tx.query(true))

    const result = await load([Permission.CanViewBoard])

    expect(result.meeting).toEqual(meeting)
    expect(tx.aborted).toBe(false)
  })

  // A block asked from inside another runs in its own savepoint too: its failure costs the curve, not the figures. It
  // runs in its parent's turn: were it to queue behind the parent instead, this would time out (the two waiting on each
  // other).
  it('shows the territory figures when their trend’s query fails', async () => {
    const figures = { total: 20, assigned: 15, late: 3 }
    vi.mocked(getManagementMetrics).mockImplementation(() => tx.query({ territories: figures }))
    vi.mocked(getTerritoryTrend).mockImplementation(() => tx.fail())
    vi.mocked(nextMeetingForViewer).mockImplementation(() => tx.query(null))

    const data = await load([Permission.CanViewTerritories, Permission.CanViewTerritoryAttributions])

    expect(data.territories).toEqual({ data: { ...figures, trend: null } })
    expect(tx.aborted).toBe(false)
  })

  // From the start of a meeting to midnight, the people who count get its card — nobody else, and nothing outside it.
  it('gives the hall usher the meetings under way with what the card needs, and nothing outside a meeting', async () => {
    const meeting = { eventId: 40, name: 'Réunion du week-end' }
    vi.mocked(listMeetingsUnderWay).mockResolvedValue([meeting] as never)

    const data = await load([Permission.CanRecordAttendance])
    expect(data.attendance).toMatchObject({
      meetings: [meeting],
      viewer: { actorId: 3, canRecord: true, canCorrect: false, timeZone: 'Europe/Paris' },
    })

    vi.mocked(listMeetingsUnderWay).mockResolvedValue([])
    expect((await load([Permission.CanRecordAttendance])).attendance).toBeNull()

    vi.mocked(listMeetingsUnderWay).mockClear()
    expect((await load([Permission.CanViewPrograms])).attendance).toBeNull()
    expect(listMeetingsUnderWay).not.toHaveBeenCalled()
  })

  it('gives a publisher their own blocks and documents, and no congregation block', async () => {
    const data = await load([Permission.CanViewBoard])
    expect(data.personal).not.toBeNull()
    expect(data.documents).toEqual({ data: { recent: [], unread: 0 } })
    expect(data.group).toBeNull()
    expect(data.activity).toBeNull()
    expect(data.roll).toBeNull()
    expect(data.territories).toBeNull()
    expect(data.programmes).toBeNull()
  })

  // The programme viewer and the board are the board's pages (CanViewBoard): an item reaches them with the right only.
  it('gives the assignments and reminders their links to the board only to those who may open it', async () => {
    const assignment = { key: 'part-1', link: '/board/dynamic/3/viewer?eventId=1' }
    vi.mocked(getUpcomingAssignments).mockResolvedValue([assignment] as never)
    vi.mocked(getImminentAssignments).mockResolvedValue({
      part: { name: 'Discours', eventName: 'Réunion', eventStartDate: new Date(0), link: '/board' },
      service: null,
    })

    const withoutBoard = await load([Permission.CanViewPrograms, Permission.CanManagePrograms])
    expect(withoutBoard.personal?.assignments).toEqual([{ ...assignment, link: null }])
    expect(withoutBoard.imminent?.part?.link).toBeNull()
    expect(withoutBoard.personal?.canViewBoard).toBe(false)

    const withBoard = await load([Permission.CanViewBoard])
    expect(withBoard.personal?.assignments).toEqual([assignment])
    expect(withBoard.imminent?.part?.link).toBe('/board')
    expect(withBoard.personal?.canViewBoard).toBe(true)
  })

  it('gives an account without a member record no personal blocks', async () => {
    const data = await load([Permission.CanViewBoard], account(null))
    expect(data.personal).toBeNull()
  })

  // The reminders of « À traiter » are the record's own parts and services: read by the member's id (42), never the
  // account's (3). The stub answers whatever id it gets, so a reminder for the account without a record would show.
  describe('the imminent reminders', () => {
    const reminderFor = (id: number) => ({
      part: { name: `Partie de ${String(id)}`, eventName: 'Réunion', eventStartDate: new Date(0), link: '/board' },
      service: null,
    })
    beforeEach(() => {
      vi.mocked(getImminentAssignments).mockImplementation(async (_db, id) => reminderFor(id))
    })

    it('reads them for the member record', async () => {
      expect((await load([Permission.CanViewBoard])).imminent).toEqual(reminderFor(42))
    })

    it('reads none for an account without a member record', async () => {
      expect((await load([Permission.CanViewBoard], account(null))).imminent).toBeNull()
    })
  })

  it('hides « Mes territoires » from someone who never held a territory', async () => {
    expect((await load([Permission.CanViewBoard])).personal?.showTerritories).toBe(false)

    vi.mocked(hasHeldTerritory).mockResolvedValue(true)
    expect((await load([Permission.CanViewBoard])).personal?.showTerritories).toBe(true)
  })

  // Asked only when « Mes territoires » would otherwise be empty: a member holding one now never needs the history.
  it('does not look up the territory history of a member holding one now', async () => {
    vi.mocked(dashboard.getUserTerritories).mockResolvedValue([{ id: 1 }] as never)
    await load([Permission.CanViewBoard])
    expect(hasHeldTerritory).not.toHaveBeenCalled()
  })

  // The next meeting is read for the audiences that can see the programme (programmes, board) only.
  it('reads no next meeting for a viewer with neither programme nor board access', async () => {
    await load([Permission.CanViewTerritories])
    expect(nextMeetingForViewer).not.toHaveBeenCalled()
  })

  // The viewer's rights are read once per load, for the documents and the next meeting alike.
  it('reads the viewer’s rights once for both the documents and the next meeting', async () => {
    await load([Permission.CanViewBoard, Permission.CanViewPrograms])
    expect(eventViewer).toHaveBeenCalledTimes(1)
    expect(vi.mocked(nextMeetingForViewer).mock.calls[0]?.[1]).toMatchObject({ reader: { prepares: true } })
  })

  it('keeps « Mes territoires » for someone holding one now', async () => {
    vi.mocked(dashboard.getUserTerritories).mockResolvedValue([{ id: 1 }] as never)
    expect((await load([Permission.CanViewBoard])).personal?.showTerritories).toBe(true)
  })

  it("summarises the overseer's group from the group page data", async () => {
    vi.mocked(getGroup).mockResolvedValue({
      id: 7,
      name: 'Nord',
      reportWindow: [{ month: 9, year: 2026 }],
      members: [],
      inactiveMembers: [],
    } as never)
    const data = await load([], account({ responsibleFor: { id: 7 } }))
    expect(data.group).toMatchObject({ data: { id: 7, name: 'Nord', canRecord: true } })
  })

  it('gives the territory servant the territory figures only', async () => {
    vi.mocked(getManagementMetrics).mockResolvedValue({
      territories: { total: 20, assigned: 15, late: 3 },
    })
    const trend = { out: [14, 15], late: [4, 3], monthAgo: { out: 14, late: 4 } }
    vi.mocked(getTerritoryTrend).mockResolvedValue(trend)
    const data = await load([Permission.CanViewTerritories, Permission.CanViewTerritoryAttributions])
    expect(data.territories).toEqual({ data: { total: 20, assigned: 15, late: 3, trend } })
    expect(data.roll).toBeNull()
  })

  it('keeps the territory figures when only their trend fails', async () => {
    vi.mocked(getManagementMetrics).mockResolvedValue({
      territories: { total: 20, assigned: 15, late: 3 },
    })
    vi.mocked(getTerritoryTrend).mockRejectedValue(new Error('boom'))
    const data = await load([Permission.CanViewTerritories, Permission.CanViewTerritoryAttributions])
    expect(data.territories).toEqual({ data: { total: 20, assigned: 15, late: 3, trend: null } })
  })

  it('gives the secretary the report progress and the roll keeper the roll', async () => {
    const progress = {
      month: { month: 9, year: 2026 },
      expected: 45,
      received: 38,
      incompleteGroups: 2,
      previous: { month: { month: 8, year: 2026 }, expected: 45, received: 44, incompleteGroups: 1 },
    }
    vi.mocked(getReportProgress).mockResolvedValue(progress)
    vi.mocked(getRollChanges).mockResolvedValue({ total: 45, arrived: 2, left: 1 })
    const data = await load([Permission.CanViewActivity, Permission.CanViewPublishers, Permission.CanManagePublishers])
    expect(data.activity?.progress).toEqual({ data: progress })
    expect(data.roll).toEqual({ data: { total: 45, arrived: 2, left: 1 } })
  })

  it('sends the behind-pace pioneers by name only to those who may open the publisher page', async () => {
    const atRisk = {
      count: 1,
      pioneers: [{ memberId: 5, firstname: 'Lina', lastname: 'Roux', groupName: 'Nord', deficit: 12 }],
    }
    vi.mocked(getReportProgress).mockResolvedValue(null as never)
    vi.mocked(getAtRiskPioneers).mockResolvedValue(atRisk)
    const withoutPage = await load([Permission.CanViewActivity])
    expect(withoutPage.activity?.pioneers).toEqual({ count: 1, pioneers: [] })
    const withPage = await load([Permission.CanViewActivity, Permission.CanViewPublishers])
    expect(withPage.activity?.pioneers).toEqual(atRisk)
  })

  it('offers creating programmes to a responsible of some kind, and to no one when the lookup fails', async () => {
    vi.mocked(responsibleKindIds).mockResolvedValue([4])
    expect((await load([Permission.CanViewPrograms])).visibility.programmes).toEqual({ canCreate: true })
    vi.mocked(responsibleKindIds).mockResolvedValue([])
    expect((await load([Permission.CanViewPrograms])).visibility.programmes).toEqual({ canCreate: false })
    vi.mocked(responsibleKindIds).mockRejectedValue(new Error('boom'))
    expect((await load([Permission.CanViewPrograms])).visibility.programmes).toEqual({ canCreate: false })
  })

  describe('« Évènements »', () => {
    // The open slots of every meeting, or of the programmes answered for by role 7 alone.
    const slot = (eventId: number) => ({ eventId, name: 'Réunion', startDate: new Date(), isDraft: false, count: 2 })
    beforeEach(() => {
      vi.mocked(getOpenParts).mockImplementation((_db, _congregationId, { roleIds }) =>
        Promise.resolve(roleIds == null ? [slot(1), slot(2)] : roleIds.includes(7) ? [slot(2)] : []),
      )
    })
    const shown = async (permissions: Permission[]) =>
      (await load([Permission.CanViewPrograms, ...permissions])).programmes?.data?.map(row => row.eventId)

    it('lists every meeting to whoever fills every schedule, « Attribuer » or « Gérer »', async () => {
      expect(await shown([Permission.CanAssignProgramParts])).toEqual([1, 2])
      expect(await shown([Permission.CanManagePrograms])).toEqual([1, 2])
    })

    it('lists a programme’s responsible the meetings they answer for', async () => {
      vi.mocked(programmeResponsibleRoleIds).mockResolvedValue([7])
      expect(await shown([])).toEqual([2])
    })

    it('shows no block to someone who answers for no programme, roles or not', async () => {
      vi.mocked(resolveEffectiveRoleIds).mockResolvedValue([3, 4])
      vi.mocked(programmeResponsibleRoleIds).mockResolvedValue([])
      expect((await load([Permission.CanViewPrograms])).programmes).toBeNull()
    })

    it('reports a failed lookup as an error, never every meeting', async () => {
      vi.mocked(programmeResponsibleRoleIds).mockRejectedValue(new Error('boom'))
      expect((await load([Permission.CanViewPrograms])).programmes).toEqual({ data: null })
    })
  })

  it('reports a failed block as such and still serves the others', async () => {
    vi.mocked(getRollChanges).mockRejectedValue(new Error('boom'))
    const data = await load([Permission.CanManagePublishers, Permission.CanViewPublishers, Permission.CanViewBoard])
    expect(data.roll).toEqual({ data: null })
    expect(data.documents).toEqual({ data: { recent: [], unread: 0 } })
  })

  describe('« Premiers pas »', () => {
    it('asks a member to subscribe to their calendar, in their assignments, only while they have no feed', async () => {
      vi.mocked(hasCalendarFeed).mockResolvedValue(false)
      const data = await load([Permission.CanViewBoard])
      expect(data.personal?.needsCalendar).toBe(true)
      // Asked once, where it helps: never again in the checklist.
      expect(data.setup).toBeNull()

      vi.mocked(hasCalendarFeed).mockResolvedValue(true)
      expect((await load([Permission.CanViewBoard])).personal?.needsCalendar).toBe(false)
    })

    it('suggests two-factor sign-in only to someone holding a responsibility, until enabled', async () => {
      const responsible = [Permission.CanViewBoard, Permission.CanViewPublishers]
      expect((await load(responsible)).setup?.personal).toEqual(['two-factor'])
      expect(await load(responsible, account({}, { twoFactorEnabledAt: new Date() }))).toMatchObject({ setup: null })
    })

    it('lists only the setup steps still to do, and nothing once the congregation is set up', async () => {
      vi.mocked(getOnboardingProgress).mockResolvedValue({
        steps: { ownRecord: true, publishers: true, groups: false, logins: true, territories: false },
        complete: false,
      })
      const admin = account({}, { twoFactorEnabledAt: new Date() })
      expect((await load(Object.values(Permission), admin)).setup?.admin).toEqual(['groups', 'territories'])

      vi.mocked(getOnboardingProgress).mockResolvedValue({
        steps: { ownRecord: true, publishers: true, groups: true, logins: true, territories: true },
        complete: true,
      })
      expect((await load(Object.values(Permission), admin)).setup).toBeNull()
    })

    it('stays closed once dismissed', async () => {
      const dismissed = account({}, { onboardingDismissedAt: new Date() })
      expect((await load([Permission.CanViewBoard, Permission.CanViewPublishers], dismissed)).setup).toBeNull()
    })

    // A demo copy refuses /me/security and is filled already: nothing to set up there.
    it('never opens in a demo copy', async () => {
      vi.mocked(getOnboardingProgress).mockResolvedValue({
        steps: { ownRecord: true, publishers: true, groups: false, logins: true, territories: false },
        complete: false,
      })
      const result = await loadDashboard(db, {
        account: account(),
        permissions: new Set(Object.values(Permission)),
        congregation: { ...congregation, demo: true },
      })
      expect(result.setup).toBeNull()
    })
  })
})
