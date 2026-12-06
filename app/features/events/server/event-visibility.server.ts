import type { Prisma } from '~/database/generated/client'
import { ScheduleStatus } from '~/features/events/model/schedule.type'
import { SHOWN_ON_SCHEDULES } from '~/features/events/model/visibility'
import { PART_HELD_BY } from '~/features/events/server/item-rooms.queries'
import { resolveEffectiveRoleIds } from '~/shared/auth/permissions.server'
import { currentAccountContext, permissionsContext, type RouteContext } from '~/shared/auth/route-context.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'

// Who sees an event that is not for everyone (spec §5.3a, D35, D62, D80): the one rule every reader of events takes,
// beside « has a published schedule ». Groups and roles are read when the reader reads.

/** Who reads: everything, for whoever prepares the programmes, or by who they are. */
export type EventViewer = { prepares: true } | PlainViewer

interface PlainViewer {
  prepares: false
  memberId: number | null
  groupIds: readonly number[]
  roleIds: readonly number[]
}

/** Paper, and a reader without an account: the events for everyone only. */
export const NO_ACCOUNT: PlainViewer = { prepares: false, memberId: null, groupIds: [], roleIds: [] }

/** Whether the rights alone show every event: preparing the programmes, in any of three ways (spec §5.3a). */
export function preparesProgrammes(can: (permission: Permission) => boolean): boolean {
  return (
    can(Permission.CanManagePrograms) || can(Permission.CanAssignProgramParts) || can(Permission.CanPublishPrograms)
  )
}

/** The reader an account is: their groups (a member's, and those they lead) and their roles, as they are now. */
export async function eventViewer(
  db: TransactionClient,
  {
    can,
    account,
  }: {
    can: (permission: Permission) => boolean
    account: { id: number; memberId: number | null; congregationId: number }
  },
): Promise<EventViewer> {
  if (preparesProgrammes(can)) return { prepares: true }
  const { congregationId } = account
  const roleIds = await resolveEffectiveRoleIds(db, account.id, congregationId)
  if (account.memberId == null) return { ...NO_ACCOUNT, roleIds }
  // A record keeps its group once its person has left, until it is anonymized.
  const member = await db.member.findFirst({
    where: { id: account.memberId, congregationId, leftAt: null },
    select: {
      id: true,
      publisherGroupId: true,
      responsibleFor: { select: { id: true } },
      deputyFor: { select: { id: true } },
    },
  })
  if (member == null) return { ...NO_ACCOUNT, roleIds }
  const groupIds = [member.publisherGroupId, member.responsibleFor?.id, member.deputyFor?.id]
  return {
    prepares: false,
    memberId: member.id,
    groupIds: [...new Set(groupIds.filter(id => id != null))],
    roleIds,
  }
}

/** The reader signed in, as a route's context has them. */
export function eventViewerOf(context: RouteContext, db: TransactionClient): Promise<EventViewer> {
  const permissions = context.get(permissionsContext)
  return eventViewer(db, {
    can: permission => permissions.has(permission),
    account: context.get(currentAccountContext),
  })
}

/**
 * The events a reader may see, an audience being the only question. Spread it into an event's where: it sets `AND` alone,
 * so it stands beside SHOWN_ON_SCHEDULES' `OR`. From an item or a schedule, nest it under `event`.
 */
export function seenBy(viewer: EventViewer): { AND?: Prisma.EventWhereInput[] } {
  if (viewer.prepares) return {}
  // Rows without their mark still restrict: private by mistake rather than public by mistake.
  const ways: Prisma.EventWhereInput[] = [{ restricted: false, audience: { none: {} } }]
  const { memberId, roleIds } = viewer
  const groupIds = [...viewer.groupIds]
  if (groupIds.length > 0) ways.push({ audience: { some: { groupId: { in: groupIds } } } })
  if (roleIds.length > 0) {
    const held = { in: [...roleIds] }
    ways.push(
      { audience: { some: { roleId: held } } },
      { template: { responsibleRoleId: held } },
      { schedules: { some: { scheduleTemplate: { responsibleRoleId: held } } } },
    )
  }
  if (memberId != null) ways.push({ audience: { some: { memberId } } })
  const assigned = assignedTo(memberId, groupIds)
  if (assigned.length > 0) {
    ways.push({ schedules: { some: { status: ScheduleStatus.Published, items: { some: { OR: assigned } } } } })
  }
  return { AND: [{ OR: ways }] }
}

/** What a person holds on an event: a duty of theirs, a part in any room, a duty of a group of theirs (D24). */
function assignedTo(memberId: number | null, groupIds: number[]): Prisma.ItemWhereInput[] {
  const held: Prisma.ItemWhereInput[] = []
  if (memberId != null) held.push({ assigneeId: memberId }, { assistantId: memberId }, PART_HELD_BY(memberId))
  if (groupIds.length > 0) held.push({ assigneeGroupId: { in: groupIds } })
  return held
}

/**
 * The events a schedule surface shows this reader (D46, author rule 2026-12-06): those they may see, with a published
 * schedule.
 * Event surfaces take seenBy alone: an event has no status (D64). Spread it into an event's where (it sets `AND`).
 */
export function shownOnSchedules(viewer: EventViewer): { AND: Prisma.EventWhereInput[] } {
  return { AND: [SHOWN_ON_SCHEDULES, ...(seenBy(viewer).AND ?? [])] }
}

/** Whether the event exists and the reader may see it: to a reader it is not for, it does not exist. */
export async function seesEvent(
  db: TransactionClient,
  viewer: EventViewer,
  eventId: number,
  congregationId: number,
): Promise<boolean> {
  return (await db.event.count({ where: { id: eventId, congregationId, ...seenBy(viewer) } })) > 0
}

/** Those of the events a reader may see, in no order: the others are to them as if they did not exist. */
export async function seenEventIds(
  db: TransactionClient,
  viewer: EventViewer,
  eventIds: readonly number[],
  congregationId: number,
): Promise<number[]> {
  const seen = await db.event.findMany({
    where: { id: { in: [...eventIds] }, congregationId, ...seenBy(viewer) },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  return seen.map(event => event.id)
}
