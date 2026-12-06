import type { UnattachedItem } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * The items of a congregation (or of some of its events) that no schedule holds yet, as a restore hands them to
 * attachEventItems. A fixture that writes the old rows (the triggers mirror them) names each item's kind by its legacy
 * key: a duty when it came from an old duty row, a part otherwise. An item the fixture wrote itself is a part.
 */
export async function unattachedItems(
  db: TransactionClient,
  congregationId: number,
  eventIds?: readonly number[],
): Promise<UnattachedItem[]> {
  const items = await db.item.findMany({
    where: { congregationId, scheduleId: null, ...(eventIds ? { eventId: { in: [...eventIds] } } : {}) },
    select: { id: true, eventId: true, legacyServiceId: true },
  })
  return items.map(item => ({
    itemId: item.id,
    eventId: item.eventId,
    kind: item.legacyServiceId == null ? 'programme' : 'duty',
  }))
}
