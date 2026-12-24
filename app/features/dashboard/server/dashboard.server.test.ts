import { beforeEach, describe, expect, it, vi } from 'vitest'
import { itemMockParts } from '~/tests/helpers/item-mock'

vi.mock('~/shared/infra/db.server', async () => {
  const { withItemMock } = await import('~/tests/helpers/item-mock')
  return {
    unscopedDb: withItemMock({
      attribution: { findMany: vi.fn() },
      boardDocument: { findMany: vi.fn(), count: vi.fn() },
      boardDynamicDocumentSettings: { findMany: vi.fn(), count: vi.fn() },
      event: { findFirst: vi.fn(), findMany: vi.fn() },
      programmeItems: { findMany: vi.fn() },
      dutyItems: { findMany: vi.fn() },
      role: { findMany: vi.fn() },
    }),
  }
})

vi.mock('~/features/absences/server/days-off.server', () => ({
  getNextDaysOffs: vi.fn(),
}))

// getNextMeeting deep-links via the shared board resolver (same one the
// assignment emails use); mock it and assert the event handed to it.
vi.mock('~/features/display-board/index.server', () => ({
  resolveProgrammeLink: vi.fn(),
  // The board owns the visibility rule; the dashboard only spreads it into a
  // where, so the shape is all that matters here.
  buildSectionVisibilityFilter: vi.fn(async () => ({
    OR: [{ visibilityRoles: { none: {} } }, { visibilityRoles: { some: { roleId: { in: [] } } } }],
  })),
  // The board decides what is visible and unread; the dashboard only orders and counts its list.
  listBoardItems: vi.fn(),
}))

const { getUserTerritories, getBoardDocuments, getNextMeeting, getUpcomingAbsences, getConflictingAssignments } =
  await import('./dashboard.server')
const { unscopedDb } = await import('~/shared/infra/db.server')
const db = itemMockParts(unscopedDb)
const { dayOf } = await import('~/shared/utils/calendar-day')
const HONOLULU = 'Pacific/Honolulu'
const { getNextDaysOffs } = await import('~/features/absences/server/days-off.server')
const { listBoardItems, resolveProgrammeLink } = await import('~/features/display-board/index.server')

const CONGREGATION_ID = 7

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.role.findMany).mockResolvedValue([] as never)
  vi.mocked(resolveProgrammeLink).mockResolvedValue('/board')
})

// --- getUserTerritories ---

describe('getUserTerritories', () => {
  it('returns territories with computed status', async () => {
    const now = new Date()
    const pastDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    const soonDate = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000)
    const futureDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

    vi.mocked(db.attribution.findMany).mockResolvedValue([
      { id: 1, startDate: now, lateDate: pastDate, territory: { id: 10, number: 'T-1', type: 'classical' } },
      { id: 2, startDate: now, lateDate: soonDate, territory: { id: 20, number: 'T-2', type: 'classical' } },
      { id: 3, startDate: now, lateDate: futureDate, territory: { id: 30, number: 'T-3', type: 'classical' } },
    ] as never)

    const result = await getUserTerritories(db, 1, { timeZone: 'UTC', now: new Date() })
    expect(result).toHaveLength(3)
    expect(result[0].status).toBe('overdue')
    expect(result[1].status).toBe('due-soon')
    expect(result[2].status).toBe('on-time')
  })

  it('excludes attributions paused for a campaign (frozen clock must not read as overdue)', async () => {
    vi.mocked(db.attribution.findMany).mockResolvedValue([] as never)

    await getUserTerritories(db as never, 7, { timeZone: 'UTC', now: new Date() })

    const where = vi.mocked(db.attribution.findMany).mock.calls[0][0]?.where
    expect(where).toMatchObject({ pausedAt: null })
  })

  it('returns empty array when user has no attributions', async () => {
    vi.mocked(db.attribution.findMany).mockResolvedValue([] as never)
    const result = await getUserTerritories(db, 1, { timeZone: 'UTC', now: new Date() })
    expect(result).toEqual([])
  })

  // Far west of any server: the day entered at the server's midnight is still the day before there.
  it('reads the due day entered, in a zone far behind the server', async () => {
    vi.mocked(db.attribution.findMany).mockResolvedValue([
      {
        id: 1,
        startDate: new Date(2026, 9, 2), // entered as 2 October
        lateDate: new Date(2026, 11, 31), // entered as 31 December
        territory: { id: 10, number: 'T-1', type: 'classical' },
      },
    ] as never)

    // 30 December, 10:00 in Honolulu: due tomorrow.
    const [loan] = await getUserTerritories(db, 1, { timeZone: HONOLULU, now: new Date('2026-12-30T20:00:00Z') })

    expect(loan.status).toBe('due-soon')
    expect(dayOf(loan.lateDate, HONOLULU)).toBe('2026-12-31')
  })
})

// --- getBoardDocuments ---

describe('getBoardDocuments', () => {
  const item = (kind: 'pdf' | 'dynamic', id: number, title: string, createdAt: Date, unread: boolean) =>
    ({ kind, id, title, createdAt, unread }) as never

  it('shows the latest documents first, read or not, with the board’s unread count', async () => {
    vi.mocked(listBoardItems).mockResolvedValue({
      sections: [],
      items: [
        item('pdf', 1, 'PDF doc', new Date(2026, 3, 20), true),
        item('pdf', 2, 'PDF doc 2', new Date(2026, 3, 24), false),
        item('dynamic', 10, 'Dynamic doc', new Date(2026, 3, 22), true),
      ],
      unreadCount: 2,
    })

    const { recent, unread } = await getBoardDocuments(db, 1, 1, { prepares: true })

    expect(recent.map(d => [d.title, d.alreadyViewed])).toEqual([
      ['PDF doc 2', true],
      ['Dynamic doc', false],
      ['PDF doc', false],
    ])
    expect(unread).toBe(2)
  })

  it('caps the list at 5 documents', async () => {
    vi.mocked(listBoardItems).mockResolvedValue({
      sections: [],
      items: Array.from({ length: 8 }, (_, i) => item('pdf', i, `PDF ${i}`, new Date(2026, 3, 10 + i), false)),
      unreadCount: 0,
    })

    expect((await getBoardDocuments(db, 1, 1, { prepares: true })).recent).toHaveLength(5)
  })
})

// --- getNextMeeting ---

// getNextMeeting reads its parts and services as items: a fixture's lists feed the part and service mocks.
function givenNextMeeting(event: { eventParts?: unknown[]; eventServiceParts?: unknown[] } | null) {
  if (event == null) {
    vi.mocked(db.event.findFirst).mockResolvedValue(null as never)
    return
  }
  const { eventParts = [], eventServiceParts = [], ...rest } = event
  vi.mocked(db.event.findFirst).mockResolvedValue(rest as never)
  vi.mocked(db.programmeItems.findMany).mockResolvedValue(eventParts as never)
  vi.mocked(db.dutyItems.findMany).mockResolvedValue(eventServiceParts as never)
}

describe('getNextMeeting', () => {
  it('returns null when no upcoming event exists', async () => {
    givenNextMeeting(null)
    const result = await getNextMeeting(db, 1, CONGREGATION_ID, { prepares: true })
    expect(result).toBeNull()
  })

  it('returns event with user part IDs identified and viewerRole tagged as speaker when viewer is the assignee', async () => {
    givenNextMeeting({
      id: 1,
      name: 'Midweek',
      startDate: new Date(2026, 3, 25),
      endDate: new Date(2026, 3, 25),
      template: { name: 'Midweek', color: '#000' },
      eventParts: [
        {
          id: 10,
          name: 'Talk',
          section: 'main',
          topic: 'Topic',
          order: 1,
          speakerLabel: null,
          readerLabel: null,
          assignee: { id: 42, firstname: 'John', lastname: 'Doe' },
          assistant: null,
        },
        {
          id: 11,
          name: 'Reading',
          section: 'main',
          topic: null,
          order: 2,
          speakerLabel: null,
          readerLabel: null,
          assignee: { id: 99, firstname: 'Jane', lastname: 'Smith' },
          assistant: null,
        },
      ],
      eventServiceParts: [
        { id: 20, name: 'Sound', assignee: { id: 42, firstname: 'John', lastname: 'Doe' } },
        { id: 21, name: 'Stage', assignee: { id: 50, firstname: 'Bob', lastname: 'Brown' } },
      ],
    } as never)

    const result = await getNextMeeting(db, 42, CONGREGATION_ID, { prepares: true })
    expect(result).not.toBeNull()
    expect(result?.userPartIds).toEqual([10])
    expect(result?.userServicePartIds).toEqual([20])
    // Viewer is the assignee on part 10 → speaker. Part 11 belongs to someone
    // else so the viewer has no role there.
    const parts = result?.eventParts ?? []
    expect(parts.find(p => p.id === 10)?.viewerRole).toBe('speaker')
    expect(parts.find(p => p.id === 11)?.viewerRole).toBeNull()
  })

  // The meeting carries its own board deep link so the urgent strip can point
  // at the specific programme viewer instead of a generic /board — resolved
  // through the same shared resolver as the assignment emails and the
  // upcoming-assignments card.
  it('resolves the board deep link via resolveProgrammeLink and returns it', async () => {
    givenNextMeeting({
      id: 55,
      templateId: 9,
      name: 'Midweek',
      startDate: new Date(2026, 3, 25),
      endDate: new Date(2026, 3, 25),
      template: null,
      eventParts: [],
      eventServiceParts: [],
    } as never)
    vi.mocked(resolveProgrammeLink).mockResolvedValue('/board/dynamic/3/viewer?eventId=55')

    const result = await getNextMeeting(db, 42, CONGREGATION_ID, { prepares: true })
    expect(result?.link).toBe('/board/dynamic/3/viewer?eventId=55')
    expect(resolveProgrammeLink).toHaveBeenCalledWith(db, { id: 55, templateId: 9 }, CONGREGATION_ID)
  })

  it('tags viewerRole as reader when viewer is the assistant (previously mislabeled speaker in the UI)', async () => {
    givenNextMeeting({
      id: 1,
      name: 'Midweek',
      startDate: new Date(2026, 3, 25),
      endDate: new Date(2026, 3, 25),
      template: null,
      eventParts: [
        {
          id: 10,
          name: 'Study',
          section: 'main',
          topic: null,
          order: 1,
          speakerLabel: null,
          readerLabel: null,
          // Different people in the two slots — this is the exact shape the
          // NextMeetingCard used to compare assignee.id vs assistant.id and
          // always return "speaker" for. The viewer here is the assistant.
          assignee: { id: 99, firstname: 'Jane', lastname: 'Smith' },
          assistant: { id: 42, firstname: 'John', lastname: 'Doe' },
        },
      ],
      eventServiceParts: [],
    } as never)

    const result = await getNextMeeting(db, 42, CONGREGATION_ID, { prepares: true })
    expect(result?.userPartIds).toEqual([10])
    expect(result?.eventParts[0].viewerRole).toBe('reader')
  })

  // Locks the shape: the Prisma select MUST project speakerLabel and readerLabel
  // on each partAssignment so the UI can render per-part role labels. A
  // regression that drops either field from the select would make the label
  // helper fall back to defaults for every part, silently masking whatever
  // admins configured.
  it('projects speakerLabel and readerLabel on every partAssignment (sentinel test)', async () => {
    givenNextMeeting({
      id: 1,
      name: 'Midweek',
      startDate: new Date(2026, 3, 25),
      endDate: new Date(2026, 3, 25),
      template: null,
      eventParts: [
        {
          id: 10,
          name: 'Bible reading',
          section: 'main',
          topic: null,
          order: 1,
          speakerLabel: 'STUDENT-SENTINEL-42',
          readerLabel: null,
          assignee: { id: 42, firstname: 'John', lastname: 'Doe' },
          assistant: null,
        },
        {
          id: 11,
          name: 'Return visit',
          section: 'main',
          topic: null,
          order: 2,
          speakerLabel: 'STUDENT-SENTINEL-99',
          readerLabel: 'HOUSEHOLDER-SENTINEL-99',
          assignee: null,
          assistant: null,
        },
      ],
      eventServiceParts: [],
    } as never)

    const result = await getNextMeeting(db, 42, CONGREGATION_ID, { prepares: true })

    expect(result?.eventParts[0]).toMatchObject({ speakerLabel: 'STUDENT-SENTINEL-42', readerLabel: null })
    expect(result?.eventParts[1]).toMatchObject({
      speakerLabel: 'STUDENT-SENTINEL-99',
      readerLabel: 'HOUSEHOLDER-SENTINEL-99',
    })

    // Also assert the Prisma select requested the fields — a fixture that
    // happened to include the sentinels would pass without this.
    const call = vi.mocked(db.programmeItems.findMany).mock.calls[0][0]
    expect(call?.select).toMatchObject({ speakerLabel: true, readerLabel: true })
    // Only that meeting's parts and services, in published schedules.
    expect(call?.where).toMatchObject({ eventId: expect.any(Number), schedule: { status: 'published' } })
    expect(vi.mocked(db.dutyItems.findMany).mock.calls[0][0]?.where).toMatchObject({
      eventId: call?.where?.eventId,
      schedule: { status: 'published' },
    })
  })

  it('returns empty arrays when user has no assignments', async () => {
    givenNextMeeting({
      id: 1,
      name: 'Midweek',
      startDate: new Date(2026, 3, 25),
      endDate: new Date(2026, 3, 25),
      template: null,
      eventParts: [
        {
          id: 10,
          name: 'Talk',
          section: 'main',
          topic: null,
          order: 1,
          assignee: { id: 99, firstname: 'Jane', lastname: 'Smith' },
          assistant: null,
        },
      ],
      eventServiceParts: [],
    } as never)

    const result = await getNextMeeting(db, 42, CONGREGATION_ID, { prepares: true })
    expect(result?.userPartIds).toEqual([])
    expect(result?.userServicePartIds).toEqual([])
  })

  // The dashboard is publisher-facing. Drafts must not surface — same
  // rationale as the other dashboard queries in this file.
  // What members may see: a published schedule, or no schedule and released.
  it('reads every event the reader may see, whatever its schedules: no status to filter on', async () => {
    givenNextMeeting(null)

    await getNextMeeting(db, 42, CONGREGATION_ID, { prepares: true })

    const call = vi.mocked(db.event.findFirst).mock.calls[0][0]
    const where = call?.where as Record<string, unknown>
    expect(where.AND).toBeUndefined()
    expect(where.OR).toBeUndefined()
  })
})

// --- getUpcomingAbsences ---

describe('getUpcomingAbsences', () => {
  it('returns up to 3 upcoming absences', async () => {
    const absences = Array.from({ length: 5 }, (_, i) => ({
      id: i,
      startDate: new Date(2026, 4, 1 + i),
      endDate: new Date(2026, 4, 2 + i),
    }))
    vi.mocked(getNextDaysOffs).mockResolvedValue(absences as never)

    const result = await getUpcomingAbsences(db, 1, 1, 'Europe/Paris')
    expect(result.upcoming).toHaveLength(3)
  })

  it('sets shouldNudge to true when no absences exist', async () => {
    vi.mocked(getNextDaysOffs).mockResolvedValue([] as never)
    const result = await getUpcomingAbsences(db, 1, 1, 'Europe/Paris')
    expect(result.shouldNudge).toBe(true)
    expect(result.upcoming).toEqual([])
  })

  it('sets shouldNudge to true when all absences are more than 2 months away', async () => {
    const farAway = new Date()
    farAway.setMonth(farAway.getMonth() + 3)
    vi.mocked(getNextDaysOffs).mockResolvedValue([{ id: 1, startDate: farAway, endDate: farAway }] as never)

    const result = await getUpcomingAbsences(db, 1, 1, 'Europe/Paris')
    expect(result.shouldNudge).toBe(true)
  })

  it('sets shouldNudge to false when an absence is within 2 months', async () => {
    const soon = new Date()
    soon.setDate(soon.getDate() + 14)
    vi.mocked(getNextDaysOffs).mockResolvedValue([{ id: 1, startDate: soon, endDate: soon }] as never)

    const result = await getUpcomingAbsences(db, 1, 1, 'Europe/Paris')
    expect(result.shouldNudge).toBe(false)
  })
})

describe('getUpcomingAbsences: the two months are the congregation’s', () => {
  // 31 May 22:30 UTC is 1 June, 10:30, in Auckland. Two months on is 1 August there.
  const now = new Date('2026-05-31T22:30:00Z')

  it('counts an absence starting on that day two months on, in the congregation’s zone', async () => {
    // 1 August 17:00 in Auckland: within two months of 1 June there, whatever the server's clock says.
    vi.mocked(getNextDaysOffs).mockResolvedValue([
      { id: 1, startDate: new Date('2026-08-01T05:00:00Z'), endDate: new Date('2026-08-01T05:00:00Z') },
    ] as never)
    const result = await getUpcomingAbsences(db, 1, 1, 'Pacific/Auckland', now)
    expect(result.shouldNudge).toBe(false)
  })

  it('nudges when the first absence starts the day after that day two months on', async () => {
    vi.mocked(getNextDaysOffs).mockResolvedValue([
      { id: 1, startDate: new Date('2026-08-02T05:00:00Z'), endDate: new Date('2026-08-02T05:00:00Z') },
    ] as never)
    const result = await getUpcomingAbsences(db, 1, 1, 'Pacific/Auckland', now)
    expect(result.shouldNudge).toBe(true)
  })

  it('clamps the day to the end of a shorter month', async () => {
    // 31 December 2026 two months on is 28 February 2027 (not 3 March): an absence starting 1 March is beyond it.
    vi.mocked(getNextDaysOffs).mockResolvedValue([
      { id: 1, startDate: new Date('2027-03-01T05:00:00Z'), endDate: new Date('2027-03-01T05:00:00Z') },
    ] as never)
    const result = await getUpcomingAbsences(db, 1, 1, 'Europe/Paris', new Date('2026-12-31T12:00:00Z'))
    expect(result.shouldNudge).toBe(true)
  })
})

describe('getConflictingAssignments', () => {
  it('only surfaces conflicts in published schedules', async () => {
    vi.mocked(db.programmeItems.findMany).mockResolvedValue([] as never)
    vi.mocked(db.dutyItems.findMany).mockResolvedValue([] as never)

    await getConflictingAssignments(db, 42)

    const [partCall] = vi.mocked(db.programmeItems.findMany).mock.calls[0]
    expect((partCall as { where: { schedule: unknown } }).where.schedule).toEqual({ status: 'published' })

    const [serviceCall] = vi.mocked(db.dutyItems.findMany).mock.calls[0]
    expect((serviceCall as { where: { schedule: unknown } }).where.schedule).toEqual({ status: 'published' })
  })
})
