import type { Prisma } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// What a field service group lists of a person: their name, and whether they are one of its active publishers. A
// change to any of these is a change to the group, so the group's `updatedAt` moves with it and the board's groups
// sheet, which reads it, knows. A phone number or a pastoral visit is no change to the group. This mirrors what the
// sheet reads (fetchPublisherGroups in display-board/server/dynamic-documents-roster.server.ts): keep the two in step.
// It errs towards touching: renaming someone in a group the sheet leaves out (not a publisher, say) still counts.
export const GROUP_LISTING_SELECT = {
  firstname: true,
  lastname: true,
  publisherGroupId: true,
  isPublisher: true,
  leftAt: true,
  inactiveAt: true,
  anonymizedAt: true,
} as const satisfies Prisma.MemberSelect

export type GroupListing = Prisma.MemberGetPayload<{ select: typeof GROUP_LISTING_SELECT }>

// A group lists whether someone has left, is inactive or was anonymised, not since when: every date here counts by
// whether it is set, so a corrected date is no change.
function listsTheSame(before: GroupListing, after: GroupListing, field: keyof GroupListing): boolean {
  const a = before[field]
  const b = after[field]
  if (a instanceof Date || b instanceof Date) return (a == null) === (b == null)
  return a === b
}

export function changesGroupListing(before: GroupListing, after: GroupListing): boolean {
  return (Object.keys(GROUP_LISTING_SELECT) as (keyof typeof GROUP_LISTING_SELECT)[]).some(
    field => !listsTheSame(before, after, field),
  )
}

/**
 * Marks as changed the groups that list a person: the ones given (their group, or both groups of a move) and the one
 * they oversee or assist, since a group names its overseer and assistant wherever their own record is filed.
 */
export async function touchGroupsListing(
  db: TransactionClient,
  congregationId: number,
  memberId: number,
  groupIds: (number | null)[],
): Promise<void> {
  const ids = groupIds.filter((id): id is number => id != null)
  await db.publisherGroup.updateMany({
    where: { congregationId, OR: [{ id: { in: ids } }, { responsibleId: memberId }, { deputyId: memberId }] },
    data: { updatedAt: new Date() },
  })
}

/** Touches the group a person new to the congregation's records is filed in, if any. */
export async function touchGroupOfNewMember(
  db: TransactionClient,
  congregationId: number,
  member: { id: number; publisherGroupId: number | null },
): Promise<void> {
  if (member.publisherGroupId == null) return
  await touchGroupsListing(db, congregationId, member.id, [member.publisherGroupId])
}

/** Touches the groups listing a person when an edit changed what they list of them, and only then. */
export async function touchGroupsOnListingChange(
  db: TransactionClient,
  congregationId: number,
  memberId: number,
  before: GroupListing,
  after: GroupListing,
): Promise<void> {
  if (!changesGroupListing(before, after)) return
  await touchGroupsListing(db, congregationId, memberId, [before.publisherGroupId, after.publisherGroupId])
}
