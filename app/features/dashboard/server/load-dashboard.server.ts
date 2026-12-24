import { AsyncLocalStorage } from 'node:async_hooks'
import { attendanceRights } from '~/features/attendance'
import { listMeetingsUnderWay } from '~/features/attendance/index.server'
import { type DashboardVisibility, dashboardVisibility } from '~/features/dashboard/model/dashboard-visibility'
import { type GroupSummary, summarizeGroup } from '~/features/dashboard/model/group-summary'
import {
  getBoardDocuments,
  getConflictingAssignments,
  getUpcomingAbsences,
  getUserTerritories,
} from '~/features/dashboard/server/dashboard.server'
import { getAtRiskPioneers } from '~/features/dashboard/server/get-at-risk-pioneers.server'
import { getImminentAssignments } from '~/features/dashboard/server/get-imminent-assignments.server'
import { getManagementMetrics } from '~/features/dashboard/server/get-management-metrics.server'
import { getOnboardingProgress, type OnboardingSteps } from '~/features/dashboard/server/get-onboarding-progress.server'
import { getOpenParts, programmeResponsibleRoleIds } from '~/features/dashboard/server/get-open-parts.server'
import { getReportProgress } from '~/features/dashboard/server/get-report-progress.server'
import { getResponsibleConflicts } from '~/features/dashboard/server/get-responsible-conflicts.server'
import { getRollChanges } from '~/features/dashboard/server/get-roll-changes.server'
import { getTerritoryTrend } from '~/features/dashboard/server/get-territory-trend.server'
import { getUpcomingAssignments } from '~/features/dashboard/server/get-upcoming-assignments.server'
import { hasCalendarFeed } from '~/features/dashboard/server/has-calendar-feed.server'
import { hasHeldTerritory } from '~/features/dashboard/server/has-held-territory.server'
import { nextMeetingForViewer } from '~/features/dashboard/server/next-meeting-for-viewer.server'
import { eventViewer } from '~/features/events/server/event-visibility.server'
import { fillsEverySchedule, responsibleKindIds } from '~/features/events/server/schedule-rights.server'
import { getGroup } from '~/features/publishers/server/groups.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'
import { inSavepoint } from '~/shared/infra/savepoint.server'
import { Permission } from '~/shared/types/permission'
import { zonedNow } from '~/shared/utils/zoned-now'

/** Whether the code running is inside a dashboard block's savepoint (loadDashboard's `safe`). */
const inBlock = new AsyncLocalStorage<boolean>()

/** A block the viewer holds a responsibility for: its data, or null when its query failed. Absent: not theirs. */
export type Block<T> = { data: T | null } | null

export type PersonalStep = 'two-factor'
export type SetupStep = keyof OnboardingSteps

const OPEN_PARTS_HORIZON_DAYS = 28

interface DashboardContext {
  account: {
    id: number
    firstname: string | null
    twoFactorEnabledAt: Date | null
    onboardingDismissedAt: Date | null
    member: {
      id: number
      firstname: string | null
      publisherGroupId: number | null
      responsibleFor: { id: number } | null
      deputyFor: { id: number } | null
    } | null
  }
  permissions: ReadonlySet<Permission>
  /** `demo`: a visitor's demo copy, which shows no « Premiers pas » (it refuses /me/security, and is filled already). */
  congregation: { id: number; timezone: string; demo?: boolean }
}

/**
 * Everything the dashboard shows one viewer, and nothing more: each block runs only when
 * `dashboardVisibility` gives it to them, and a failing block is reported in place instead of
 * taking the page down.
 */
export async function loadDashboard(db: TransactionClient, context: DashboardContext, now: Date = new Date()) {
  const { account, permissions, congregation } = context
  const congregationId = congregation.id
  const memberId = account.member?.id ?? null
  const local = zonedNow(congregation.timezone, now)
  const canViewBoard = permissions.has(Permission.CanViewBoard)
  const dismissed = account.onboardingDismissedAt != null || congregation.demo === true

  // The blocks share one transaction: each runs in a savepoint of its own, so one whose query fails costs its own block
  // only, where it would abort the transaction and fail every block after it (25P02). Savepoints on one transaction
  // can't overlap, so the blocks take turns; one asked from inside another (the trend in the figures) runs in its turn.
  // A savepoint lost (the transaction itself dead: a timeout, a dropped connection) is logged as each block's failure
  // too; the page fails at the commit anyway, so this only costs log lines, never a page that degrades instead.
  let turn: Promise<unknown> = Promise.resolve()
  const safe = <T>(label: string, run: () => Promise<T>): Promise<T | null> => {
    const attempt = () =>
      inBlock
        .run(true, () => inSavepoint(db, run))
        .catch((error: unknown) => {
          logger.error(`Dashboard widget "${label}" failed for user ${account.id}`, error)
          return null
        })
    if (inBlock.getStore() === true) return attempt()
    const result = turn.then(attempt)
    turn = result
    return result
  }
  const forMember = <T>(label: string, run: (id: number) => Promise<T>) =>
    memberId == null ? Promise.resolve(null) : safe(label, () => run(memberId))
  // A kind's own responsible creates its events, as the programmes list offers; a failed lookup offers nothing.
  const createsProgrammes =
    permissions.has(Permission.CanViewPrograms) &&
    !permissions.has(Permission.CanManagePrograms) &&
    ((await safe('creatable-kinds', () => responsibleKindIds(db, account.id, congregationId)))?.length ?? 0) > 0
  const visibility = dashboardVisibility({ permissions, member: account.member, createsProgrammes })
  // What the viewer may read of the events: one lookup for the documents and the next meeting alike, and none when
  // neither shows.
  const reader =
    visibility.documents != null || visibility.meetingAudience != null
      ? await safe('event-viewer', () =>
          eventViewer(db, {
            can: permission => permissions.has(permission),
            account: { id: account.id, memberId, congregationId },
          }),
        )
      : null
  // A block reads the viewer's rights through this: a failed lookup costs the block that needs it, as its own failure.
  const readerOrFail = () => {
    if (reader == null) throw new Error('The event rights of the viewer could not be read')
    return reader
  }

  const when = <T>(applies: unknown, label: string, run: () => Promise<T>) =>
    applies ? safe(label, run) : Promise.resolve(null)
  const block = async <T>(applies: unknown, label: string, run: () => Promise<T>): Promise<Block<T>> =>
    applies ? { data: await safe(label, run) } : null

  const [
    personalTerritories,
    assignments,
    imminent,
    dayoffConflict,
    absences,
    meeting,
    responsibleConflicts,
    boardDocuments,
    programmes,
    territoryFigures,
    reportProgress,
    pioneers,
    roll,
    group,
    adminSetup,
    calendarFeed,
    attendanceMeetings,
  ] = await Promise.all([
    loadPersonalTerritories(),
    forMember('upcoming-assignments', id => getUpcomingAssignments(db, id, congregationId)),
    forMember('imminent-assignments', id => getImminentAssignments(db, id, congregationId)),
    forMember('dayoff-conflict', id => getConflictingAssignments(db, id)),
    safe('absences', () => getUpcomingAbsences(db, account.id, congregationId, congregation.timezone, now)),
    when(visibility.meetingAudience, 'next-meeting', () =>
      nextMeetingForViewer(db, {
        accountId: account.id,
        memberId,
        congregationId,
        permissions,
        audience: visibility.meetingAudience,
        reader: readerOrFail(),
      }),
    ),
    when(visibility.responsibleConflicts, 'responsible-conflicts', () =>
      // « Attribuer » and « Gérer » answer for every schedule, as on the open parts and the absences.
      getResponsibleConflicts(
        db,
        account.id,
        congregationId,
        fillsEverySchedule(permission => permissions.has(permission)),
      ),
    ),
    when(visibility.documents, 'documents', () => getBoardDocuments(db, account.id, congregationId, readerOrFail())),
    loadOpenParts(),
    block(visibility.territories, 'territory-figures', async () => {
      // The trend is extra: if it fails, the figures still show, without their curve. One after the other: the trend's
      // savepoint must not overlap the figures' queries.
      const metrics = await getManagementMetrics(db, congregationId, now, { includeTerritories: true })
      const trend = await safe('territory-trend', () =>
        getTerritoryTrend(db, congregationId, congregation.timezone, now),
      )
      return metrics.territories == null ? null : { ...metrics.territories, trend }
    }),
    block(visibility.activity, 'report-progress', () =>
      getReportProgress(db, congregationId, congregation.timezone, now),
    ),
    when(visibility.activity, 'at-risk-pioneers', async () => {
      const atRisk = await getAtRiskPioneers(db, congregationId, local)
      // Names and deficits only for those who may open the publisher page; the others get the count.
      return visibility.activity?.canOpenPublisher ? atRisk : { count: atRisk.count, pioneers: [] }
    }),
    block(visibility.roll, 'roll', () => getRollChanges(db, congregationId, congregation.timezone, now)),
    loadGroup(),
    when(visibility.setup && !dismissed, 'onboarding', () =>
      getOnboardingProgress(db, { accountId: account.id, memberId, congregationId }),
    ),
    when(memberId != null, 'calendar-feed', () => hasCalendarFeed(db, account.id)),
    when(visibility.attendance, 'attendance', () =>
      listMeetingsUnderWay(db, { congregationId, timeZone: congregation.timezone, now }),
    ),
  ])

  // « Attribuer » and « Gérer » see every meeting; a programme's responsible, only the parts of the programmes they
  // answer for; anyone else, no block. A failed lookup shows the block's error, never every meeting.
  async function loadOpenParts(): Promise<Block<Awaited<ReturnType<typeof getOpenParts>>>> {
    if (visibility.programmes == null) return null
    const horizon = { days: OPEN_PARTS_HORIZON_DAYS, now }
    if (fillsEverySchedule(permission => permissions.has(permission))) {
      return { data: await safe('open-parts', () => getOpenParts(db, congregationId, { roleIds: null, ...horizon })) }
    }
    const roleIds = await safe('responsible-roles', () => programmeResponsibleRoleIds(db, account.id, congregationId))
    if (roleIds == null) return { data: null }
    if (roleIds.length === 0) return null
    return { data: await safe('open-parts', () => getOpenParts(db, congregationId, { roleIds, ...horizon })) }
  }

  // The history is asked only when « Mes territoires » would be empty: a member holding one now needs no more.
  async function loadPersonalTerritories() {
    const territories = await forMember('territories', id => getUserTerritories(db, id))
    const heldTerritory =
      territories?.length === 0
        ? await forMember('territory-history', id => hasHeldTerritory(db, id, congregationId))
        : null
    return { territories, heldTerritory }
  }

  async function loadGroup(): Promise<Block<GroupSummary & { canRecord: boolean }>> {
    const led = visibility.group
    if (led == null) return null
    const data = await safe('group', async () => {
      const found = await getGroup(db, led.groupId, congregationId, { timezone: congregation.timezone, now })
      return found == null ? null : { ...summarizeGroup(found), canRecord: led.canRecord }
    })
    return { data }
  }

  return {
    firstname: displayName(account),
    timezone: congregation.timezone,
    visibility,
    personal:
      memberId == null
        ? null
        : personalBlocks({
            ...personalTerritories,
            assignments: assignments?.map(row => onBoard(row, canViewBoard)) ?? null,
            calendarFeed,
            dayoffConflict,
            canViewBoard,
          }),
    absences,
    meeting,
    imminent: reminders(imminent, canViewBoard),
    responsibleConflicts,
    documents: visibility.documents ? { data: boardDocuments } : null,
    programmes,
    territories: territoryFigures,
    activity: reportProgress == null ? null : { progress: reportProgress, pioneers },
    roll,
    group,
    setup: dismissed ? null : setupFor(visibility, adminSetup, account),
    // The meetings under way, each with its attendance card; none outside a meeting.
    attendance:
      attendanceMeetings == null || attendanceMeetings.length === 0
        ? null
        : {
            meetings: attendanceMeetings,
            viewer: { actorId: account.id, ...attendanceRights(permissions), timeZone: congregation.timezone },
            now,
          },
  }
}

/**
 * The programme viewer and the board are the board's pages, behind its right: an item reaches them with the right only,
 * and without it shows without a link.
 */
function onBoard<R extends { link: string | null }>(row: R, canViewBoard: boolean): R {
  return canViewBoard ? row : { ...row, link: null }
}

function reminders(imminent: Awaited<ReturnType<typeof getImminentAssignments>> | null, canViewBoard: boolean) {
  if (imminent == null) return null
  return {
    part: imminent.part && onBoard(imminent.part, canViewBoard),
    service: imminent.service && onBoard(imminent.service, canViewBoard),
  }
}

// `||`, not `??`: an account can carry an empty-string name.
function displayName(account: DashboardContext['account']) {
  return account.member?.firstname || account.firstname || null
}

function personalBlocks<T, A, D>(found: {
  territories: T[] | null
  heldTerritory: boolean | null
  assignments: A
  calendarFeed: boolean | null
  dayoffConflict: D
  canViewBoard: boolean
}) {
  return {
    territories: found.territories,
    // Never shown empty to someone who never held a territory; a failed query still shows its error.
    showTerritories: found.territories == null || found.territories.length > 0 || found.heldTerritory === true,
    assignments: found.assignments,
    // Asked where it helps, in the assignments block, and only until they subscribe.
    needsCalendar: found.calendarFeed === false,
    dayoffConflict: found.dayoffConflict,
    canViewBoard: found.canViewBoard,
  }
}

// « Premiers pas » lists only what is still to do, and closes for good once dismissed or done.
function setupFor(
  visibility: DashboardVisibility,
  admin: Awaited<ReturnType<typeof getOnboardingProgress>> | null,
  account: DashboardContext['account'],
): { admin: SetupStep[] | null; personal: PersonalStep[]; accountId: number } | null {
  if (account.onboardingDismissedAt != null) return null
  const adminSteps =
    admin == null || admin.complete
      ? null
      : (Object.keys(admin.steps) as SetupStep[]).filter(step => !admin.steps[step])
  const personal: PersonalStep[] = []
  if (visibility.suggestTwoFactor && account.twoFactorEnabledAt == null) personal.push('two-factor')
  if ((adminSteps == null || adminSteps.length === 0) && personal.length === 0) return null
  return { admin: adminSteps, personal, accountId: account.id }
}

export type DashboardData = Awaited<ReturnType<typeof loadDashboard>>
