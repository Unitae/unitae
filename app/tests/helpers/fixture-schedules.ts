import type { TransactionClient } from '~/shared/infra/db.server'

// Writes an event with its schedules, their rooms and their items straight into the schedule tables, the way a test
// fixture states what it needs: every schedule carries its own status (no event status exists any more), every item is
// placed in the schedule of its kind, and the rooms, allowed roles and room rows of an item are given beside it. Nothing
// goes through the app's writers, so a test that wants a schedule in a given state says so here.

export type FixtureScheduleKind = 'programme' | 'duty'

export interface FixtureSchedule {
  kind: FixtureScheduleKind
  /** Defaults to draft. */
  status?: 'draft' | 'published'
  name?: string | null
  key?: string | null
  order?: number
  scheduleTemplateId?: number | null
  /**
   * A duty schedule's rooms, in order; an item names one in its `rooms`. A programme's rooms are not written here: its
   * main room and its track rooms come from the database triggers (Schedule_rooms, Item_room), so a programme refuses them.
   */
  rooms?: Array<{ name: string; key?: string | null; order?: number }>
}

export interface FixtureItemRoom {
  /** The name of a room of the item's schedule. */
  room: string
  hasConflict?: boolean
  assigneeId?: number | null
  assistantId?: number | null
  externalSpeakerId?: number | null
}

export interface FixtureItem {
  name: string
  /** The kind of the schedule holding the item. Defaults to programme; that kind's schedule must be given. */
  kind?: FixtureScheduleKind
  order?: number
  section?: string
  track?: string
  trackOrder?: number | null
  topic?: string
  note?: string
  durationMin?: number | null
  speakerLabel?: string | null
  readerLabel?: string | null
  hasConflict?: boolean
  allowExternalSpeaker?: boolean
  allowsGroup?: boolean
  allowsText?: boolean
  assigneeId?: number | null
  assistantId?: number | null
  externalSpeakerId?: number | null
  assigneeGroupId?: number | null
  assigneeText?: string | null
  templateItemId?: number | null
  presetId?: number | null
  allowedRoles?: Array<{ roleId: number; slot: string }>
  rooms?: FixtureItemRoom[]
}

export interface FixtureEventInput {
  name: string
  startDate: Date
  endDate: Date
  description?: string
  allDay?: boolean
  restricted?: boolean
  templateId?: number | null
  origin?: string
  createdById?: number | null
}

export interface FixtureEventWrite {
  eventId: number
  /** The schedules' ids, in the order given. */
  scheduleIds: number[]
  /** The items' ids, in the order given. */
  itemIds: number[]
}

/**
 * Writes an event, its schedules and its items inside the caller's transaction. A schedule is `draft` unless its
 * status says otherwise. An item whose kind has no schedule given throws: the fixture would otherwise hide a missing
 * schedule behind an item the readers never see.
 */
export async function writeFixtureEvent(
  db: TransactionClient,
  congregationId: number,
  event: FixtureEventInput,
  content: { schedules?: FixtureSchedule[]; items?: FixtureItem[] } = {},
): Promise<FixtureEventWrite> {
  const created = await db.event.create({
    data: {
      name: event.name,
      description: event.description ?? '',
      startDate: event.startDate,
      endDate: event.endDate,
      allDay: event.allDay ?? false,
      restricted: event.restricted ?? false,
      templateId: event.templateId ?? null,
      origin: event.origin ?? 'manual',
      createdById: event.createdById ?? null,
      congregationId,
    },
    select: { id: true },
  })
  const eventId = created.id

  const schedules = content.schedules ?? []
  const { scheduleIds, roomIds } = await writeSchedules(db, congregationId, eventId, schedules)
  const itemIds: number[] = []
  for (const [index, item] of (content.items ?? []).entries()) {
    itemIds.push(await writeItem(db, { congregationId, eventId, item, index, schedules, scheduleIds, roomIds }))
  }

  return { eventId, scheduleIds, itemIds }
}

async function writeSchedules(
  db: TransactionClient,
  congregationId: number,
  eventId: number,
  schedules: FixtureSchedule[],
): Promise<{ scheduleIds: number[]; roomIds: Map<string, number> }> {
  const scheduleIds: number[] = []
  const roomIds = new Map<string, number>()
  for (const [index, schedule] of schedules.entries()) {
    const row = await db.schedule.create({
      data: {
        eventId,
        kind: schedule.kind,
        status: schedule.status ?? 'draft',
        name: schedule.name ?? null,
        // A schedule needs a name or a key (Schedule_label_check): its kind stands in when neither is given.
        key: schedule.key ?? (schedule.name ? null : schedule.kind),
        order: schedule.order ?? index,
        scheduleTemplateId: schedule.scheduleTemplateId ?? null,
        congregationId,
      },
      select: { id: true },
    })
    scheduleIds.push(row.id)
    if (schedule.kind === 'programme' && schedule.rooms?.length) {
      throw new Error('writeFixtureEvent: a programme has no rooms given: its rooms follow the items tracks (triggers)')
    }
    for (const [roomIndex, room] of (schedule.rooms ?? []).entries()) {
      const roomRow = await db.scheduleRoom.create({
        data: {
          scheduleId: row.id,
          name: room.name,
          key: room.key ?? null,
          order: room.order ?? roomIndex,
          congregationId,
        },
        select: { id: true },
      })
      roomIds.set(`${schedule.kind}:${room.name}`, roomRow.id)
    }
  }
  return { scheduleIds, roomIds }
}

interface ItemWrite {
  congregationId: number
  eventId: number
  item: FixtureItem
  index: number
  schedules: FixtureSchedule[]
  scheduleIds: number[]
  roomIds: Map<string, number>
}

/** The item's columns, its defaults filled in: an item the test does not describe is a plain programme part. */
function itemColumns(item: FixtureItem, index: number) {
  return {
    name: item.name,
    order: item.order ?? index,
    section: item.section ?? '',
    track: item.track ?? '',
    trackOrder: item.trackOrder ?? null,
    topic: item.topic ?? '',
    note: item.note ?? '',
    durationMin: item.durationMin ?? null,
    speakerLabel: item.speakerLabel ?? null,
    readerLabel: item.readerLabel ?? null,
    hasConflict: item.hasConflict ?? false,
    allowExternalSpeaker: item.allowExternalSpeaker ?? false,
    allowsGroup: item.allowsGroup ?? false,
    allowsText: item.allowsText ?? false,
    assigneeId: item.assigneeId ?? null,
    assistantId: item.assistantId ?? null,
    externalSpeakerId: item.externalSpeakerId ?? null,
    assigneeGroupId: item.assigneeGroupId ?? null,
    assigneeText: item.assigneeText ?? null,
    templateItemId: item.templateItemId ?? null,
    presetId: item.presetId ?? null,
  }
}

async function writeItem(db: TransactionClient, write: ItemWrite): Promise<number> {
  const { congregationId, eventId, item, index, schedules, scheduleIds, roomIds } = write
  const kind = item.kind ?? 'programme'
  const scheduleIndex = schedules.findIndex(schedule => schedule.kind === kind)
  if (scheduleIndex === -1) {
    throw new Error(`writeFixtureEvent: item "${item.name}" needs a ${kind} schedule, none is given`)
  }
  const row = await db.item.create({
    data: { ...itemColumns(item, index), eventId, scheduleId: scheduleIds[scheduleIndex], congregationId },
    select: { id: true },
  })
  if (kind === 'programme' && item.rooms?.length) {
    throw new Error(`writeFixtureEvent: programme item "${item.name}" has rooms given: its track names its room`)
  }
  await writeItemLinks(db, { congregationId, itemId: row.id, item, kind, roomIds })
  return row.id
}

async function writeItemLinks(
  db: TransactionClient,
  link: {
    congregationId: number
    itemId: number
    item: FixtureItem
    kind: FixtureScheduleKind
    roomIds: Map<string, number>
  },
): Promise<void> {
  const { congregationId, itemId, item, kind, roomIds } = link
  if (item.allowedRoles?.length) {
    await db.itemAllowedRole.createMany({
      data: item.allowedRoles.map(role => ({ itemId, roleId: role.roleId, slot: role.slot, congregationId })),
    })
  }
  for (const room of item.rooms ?? []) {
    const roomId = roomIds.get(`${kind}:${room.room}`)
    if (roomId === undefined) {
      throw new Error(`writeFixtureEvent: item "${item.name}" names room "${room.room}", none of its schedule has it`)
    }
    await db.itemRoom.create({
      data: {
        itemId,
        roomId,
        hasConflict: room.hasConflict ?? false,
        assigneeId: room.assigneeId ?? null,
        assistantId: room.assistantId ?? null,
        externalSpeakerId: room.externalSpeakerId ?? null,
        congregationId,
      },
    })
  }
}
