import { addTemplateRoom, setTemplatePartRooms } from '~/features/events/index.server'
import { createProgrammeOnDay } from '~/features/events/server/programme-creation.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Two meetings of one kind whose first part is held in « Salle principale » and « Salle B », a speaker in each (and a
 * second speaker in each when `seconds` names one):
 * `rows` as the app creates it (one item, a row per room), `copies` as meetings created before the rooms change still hold it (an
 * item per room), split by hand from a created one. Every reader must show them alike. The kind and its programme
 * template must exist (seedDefaultTemplates, then its programme part); the people are the caller's.
 */
export async function seedMeetingsInRooms(
  db: TransactionClient,
  input: {
    kindId: number
    days: [string, string]
    /** The speaker of each room; null leaves it open. */
    speakers: [number | null, number | null]
    /** A second speaker per room, when the test needs one. */
    seconds?: [number | null, number | null]
  },
  ctx: { congregationId: number; actorId: number; timezone?: string },
) {
  const { congregationId, actorId } = ctx
  // The kind's first programme part, as its template item (the rooms are the item's own). A kind's items are
  // those of its schedule templates.
  const first = await db.templateItem.findFirstOrThrow({
    where: {
      congregationId,
      scheduleTemplate: { kind: 'programme', eventKinds: { some: { eventKindId: input.kindId } } },
    },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
  })
  const scheduleTemplateId = first.scheduleTemplateId as number
  const added = await addTemplateRoom(db, scheduleTemplateId, 'Salle B', congregationId, actorId)
  if (added.outcome !== 'added') throw new Error(`Salle B not added: ${added.outcome}`)
  await setTemplatePartRooms(db, scheduleTemplateId, first.id, [added.id], congregationId)

  /** A meeting as creation gives it, its part's rooms in order, each room's people on its row. */
  const meeting = async (day: string) => {
    const event = await createProgrammeOnDay(
      db,
      { templateId: input.kindId, day },
      { congregationId, timezone: ctx.timezone ?? 'Europe/Paris', actorId },
    )
    const part = await db.item.findFirstOrThrow({
      where: { eventId: event.id, name: first.name, schedule: { kind: 'programme' } },
      include: { rooms: { include: { room: true } } },
    })
    const rows = part.rooms.sort((a, b) => a.room.order - b.room.order)
    if (rows.length !== 2) throw new Error(`expected a row per room, got ${rows.length}`)
    for (const [index, row] of rows.entries()) {
      await db.itemRoom.update({
        where: { id: row.id },
        data: { assigneeId: input.speakers[index], assistantId: input.seconds?.[index] ?? null },
      })
    }
    return { eventId: event.id, part, rows }
  }

  const rows = await meeting(input.days[1])
  // The same meeting as before : « Salle B »'s row taken off the part, an item of its own in that room.
  const copies = await meeting(input.days[0])
  const [, second] = copies.rows as [(typeof copies.rows)[number], (typeof copies.rows)[number]]
  await db.itemRoom.delete({ where: { id: second.id } })
  const { id: _id, createdAt: _c, updatedAt: _u, rooms: _r, ...fields } = copies.part
  await db.item.create({
    data: {
      ...fields,
      track: 'Salle B',
      trackOrder: 2,
      assigneeId: input.speakers[1],
      assistantId: input.seconds?.[1] ?? null,
    },
  })
  // Its main room's copy reads as before the rooms change too: its people on the item as well as on its row.
  await db.item.update({
    where: { id: copies.part.id },
    data: { trackOrder: 1, assigneeId: input.speakers[0], assistantId: input.seconds?.[0] ?? null },
  })
  return { copies: copies.eventId, rows: rows.eventId, partName: first.name, partSection: first.section }
}
