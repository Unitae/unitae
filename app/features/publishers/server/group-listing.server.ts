import type { TransactionClient } from '~/shared/infra/db.server'

// What a field service group lists of a person: their name, and whether they are one of its publishers. A change to
// any of these is a change to the group, so the group's `updatedAt` moves with it and whatever reads the group (the
// board's groups sheet) knows. A phone number or a pastoral visit is no change to the group.
export const GROUP_LISTING_SELECT = {
  firstname: true,
  lastname: true,
  publisherGroupId: true,
  isPublisher: true,
  leftAt: true,
  inactiveAt: true,
  anonymizedAt: true,
} as const

export type GroupListing = {
  firstname: string
  lastname: string
  publisherGroupId: number | null
  isPublisher: boolean
  leftAt: Date | null
  inactiveAt: Date | null
  anonymizedAt: Date | null
}

// A group lists whether someone has left, is inactive or was anonymised, not since when: a corrected date is no change.
function listsTheSame(before: GroupListing, after: GroupListing, field: keyof GroupListing): boolean {
  const a = before[field]
  const b = after[field]
  if (a instanceof Date || b instanceof Date) return (a == null) === (b == null)
  return a === b
}

export function changesGroupListing(before: GroupListing, after: GroupListing): boolean {
  return (Object.keys(GROUP_LISTING_SELECT) as (keyof GroupListing)[]).some(
    field => !listsTheSame(before, after, field),
  )
}

/**
 * Marks as changed the groups that list a person: the ones given (their group before and after a move) and the one
 * they oversee or assist, whose leaders the group names whatever group they are filed in.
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
