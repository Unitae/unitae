import type { TransactionClient } from '~/shared/infra/db.server'

type People = {
  assigneeId?: number | null
  assistantId?: number | null
  externalSpeakerId?: number | null
  hasConflict?: boolean
}

/**
 * Puts people on an item where they live (parallel rooms R5): a meeting part's on its row (its only room's, else its
 * main room's, or the room named), a duty's on the item itself. For fixtures; the app writes them through its writers.
 */
export async function setItemPeople(db: TransactionClient, itemId: number, people: People, roomId?: number) {
  const rows = await db.itemRoom.findMany({
    where: { itemId },
    select: { id: true, roomId: true, room: { select: { key: true } } },
  })
  if (rows.length === 0) {
    await db.item.update({ where: { id: itemId }, data: people })
    return
  }
  const row =
    roomId != null
      ? rows.find(each => each.roomId === roomId)
      : rows.length === 1
        ? rows[0]
        : rows.find(each => each.room.key === 'main')
  if (row == null) throw new Error(`item ${itemId} holds no such room`)
  await db.itemRoom.update({ where: { id: row.id }, data: people })
}
