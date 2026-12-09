import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// Who holds a part's slot or a duty: a member, a visiting speaker, a publisher group, or free text. Written by the
// manual writers only (the assign and remove routes, the event editor's duties), never by the job or a repetition's
// values: those write the holder columns directly and stay unaudited.

export type Holder = { memberId: number } | { externalSpeakerId: number } | { groupId: number } | { text: string }

/** A change of one slot: who held it before the write, and who holds it after. `role` is a part's speaker or reader. */
export interface HolderChange {
  role?: 'speaker' | 'reader'
  before: Holder | null
  after: Holder | null
}

export interface AssignedItem {
  itemId: number
  kind: 'part' | 'duty'
  eventId: number
  event: string
  item: string
  congregationId: number
  actorId: number
}

/** The holder a duty's columns name, or null for nobody. */
export function dutyHolderOf(columns: {
  assigneeId: number | null
  assigneeGroupId: number | null
  assigneeText: string | null
}): Holder | null {
  if (columns.assigneeId != null) return { memberId: columns.assigneeId }
  if (columns.assigneeGroupId != null) return { groupId: columns.assigneeGroupId }
  if (columns.assigneeText != null) return { text: columns.assigneeText }
  return null
}

function sameHolder(a: Holder | null, b: Holder | null): boolean {
  if (a == null || b == null) return a === b
  if ('memberId' in a && 'memberId' in b) return a.memberId === b.memberId
  if ('externalSpeakerId' in a && 'externalSpeakerId' in b) return a.externalSpeakerId === b.externalSpeakerId
  if ('groupId' in a && 'groupId' in b) return a.groupId === b.groupId
  if ('text' in a && 'text' in b) return a.text === b.text
  return false
}

/**
 * The name an entry keeps beside a holder: only a group's or a text's. A member or a visiting speaker is a person
 * whose name changes or is anonymised, so the entry keeps their id alone and the page names them as they are.
 */
async function storedNameOf(db: TransactionClient, congregationId: number, holder: Holder): Promise<string | null> {
  if ('text' in holder) return holder.text
  if ('groupId' in holder) {
    const group = await db.publisherGroup.findFirst({
      where: { id: holder.groupId, congregationId },
      select: { name: true },
    })
    return group?.name ?? null
  }
  return null
}

/** The holder's id, as the entry keeps it beside its name. */
function idsOf(holder: Holder): Record<string, number> {
  if ('memberId' in holder) return { memberId: holder.memberId }
  if ('externalSpeakerId' in holder) return { externalSpeakerId: holder.externalSpeakerId }
  if ('groupId' in holder) return { groupId: holder.groupId }
  return {}
}

async function record(
  db: TransactionClient,
  item: AssignedItem,
  change: 'assigned' | 'unassigned',
  role: HolderChange['role'],
  holder: Holder,
): Promise<void> {
  const who = await storedNameOf(db, item.congregationId, holder)
  await auditInTransaction(db, {
    action: change === 'assigned' ? AuditAction.EventAssignmentAssigned : AuditAction.EventAssignmentUnassigned,
    congregationId: item.congregationId,
    actorId: item.actorId,
    entityType: 'Item',
    entityId: item.itemId,
    metadata: {
      kind: item.kind,
      eventId: item.eventId,
      event: item.event,
      item: item.item,
      ...(role != null && { role }),
      ...idsOf(holder),
      ...(who != null && { who }),
    },
  })
}

/**
 * Writes one entry per slot that changed: the holder given away, then the holder given. A slot saved with the same
 * holder writes nothing; a holder replaced writes two entries, one each way.
 */
export async function auditHolderChanges(
  db: TransactionClient,
  item: AssignedItem,
  changes: HolderChange[],
): Promise<void> {
  for (const change of changes) {
    if (sameHolder(change.before, change.after)) continue
    if (change.before != null) await record(db, item, 'unassigned', change.role, change.before)
    if (change.after != null) await record(db, item, 'assigned', change.role, change.after)
  }
}
