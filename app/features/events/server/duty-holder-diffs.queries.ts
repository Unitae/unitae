import type { AssignmentDiff } from '~/features/events/model/assignment-diffs'
import type { HolderColumns } from '~/features/events/model/duty-holder'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Whom a duty changing hands tells: the person, or a group's overseer and assistant with the group named; a text
 * tells nobody. Those it leaves come first: one it comes back to, through their group or on their own, is told last
 * that it is theirs.
 */
export async function dutyHolderDiffs(
  db: TransactionClient,
  previous: HolderColumns,
  next: HolderColumns,
  congregationId: number,
): Promise<AssignmentDiff[]> {
  const samePerson = previous.assigneeId === next.assigneeId
  const sameGroup = previous.assigneeGroupId === next.assigneeGroupId
  // One query at a time: the transaction client runs one query at a time.
  const left = sameGroup ? [] : await leadersOf(db, previous.assigneeGroupId, congregationId)
  const given = sameGroup ? [] : await leadersOf(db, next.assigneeGroupId, congregationId)
  const role = 'servant' as const
  return [
    ...(samePerson || previous.assigneeId == null
      ? []
      : [{ role, previousMemberId: previous.assigneeId, newMemberId: null }]),
    ...left.map(({ memberId, group }) => ({ role, previousMemberId: memberId, newMemberId: null, group })),
    ...(samePerson || next.assigneeId == null ? [] : [{ role, previousMemberId: null, newMemberId: next.assigneeId }]),
    ...given.map(({ memberId, group }) => ({ role, previousMemberId: null, newMemberId: memberId, group })),
  ]
}

/** A group's overseer and assistant; nobody for a group that is gone. */
async function leadersOf(db: TransactionClient, groupId: number | null, congregationId: number) {
  if (groupId == null) return []
  const group = await db.publisherGroup.findFirst({
    where: { id: groupId, congregationId },
    select: { name: true, responsibleId: true, deputyId: true },
  })
  if (group == null) return []
  return [group.responsibleId, group.deputyId].flatMap(memberId =>
    memberId == null ? [] : [{ memberId, group: group.name }],
  )
}
