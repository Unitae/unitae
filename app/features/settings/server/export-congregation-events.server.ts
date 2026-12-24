import { asItsMainRoom, roomLabel } from '~/features/events'
import { kindOfSlot, PART_ITEMS, SERVICE_ITEMS } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { exportAudiences } from './export-audiences.server'
import type { ExportStep } from './export-steps.type'

export function eventSteps(db: TransactionClient, congregationId: number): ExportStep[] {
  return [
    {
      name: 'events',
      export: () =>
        db.event.findMany({
          select: {
            id: true,
            name: true,
            description: true,
            startDate: true,
            endDate: true,
            // Whole days (2.32).
            allDay: true,
            // How it takes place (2.41): the Prisma enum's member, null when not set.
            format: true,
            templateId: true,
            createdById: true,
            createdAt: true,
            // No status from 2.39 on: each schedule carries its own (schedules.ndjson).
            origin: true,
            // The occurrence it stands for, whether it was changed on its own and when it got its kind's
            // schedules (2.34).
            recurrenceRuleId: true,
            occurrenceDay: true,
            changedOnce: true,
            schedulesGivenAt: true,
            // The untouched mark (T13, 2.39): restored once the event's content is in, so a meeting a person changed
            // is not taken for the job's untouched one.
            contentChangedAt: true,
          },
        }),
    },
    {
      // Who each restricted kind, repetition and event is for (2.36): a line each, nobody left on it included.
      name: 'event-audiences',
      export: () => exportAudiences(db, congregationId),
    },
    {
      // Each event's answers to its type's questions (2.27).
      name: 'event-field-values',
      export: () =>
        db.eventFieldValue.findMany({
          select: { eventId: true, fieldId: true, value: true, memberId: true },
          orderBy: [{ eventId: 'asc' }, { fieldId: 'asc' }],
        }),
    },
    {
      // memberId is the person's record (null when the declaring account had none), accountId who declared it — the
      // owner when there is no record.
      name: 'absences',
      export: () =>
        db.absence.findMany({
          select: {
            id: true,
            startDate: true,
            endDate: true,
            note: true,
            memberId: true,
            accountId: true,
            createdAt: true,
          },
          orderBy: { id: 'asc' },
        }),
    },
    {
      name: 'attendance',
      export: () =>
        db.attendance.findMany({
          select: {
            eventId: true,
            inPerson: true,
            inPersonById: true,
            inPersonAt: true,
            online: true,
            onlineById: true,
            onlineAt: true,
          },
        }),
    },
    {
      // Each event's schedules, each with its own status (2.21).
      name: 'schedules',
      export: () =>
        db.schedule.findMany({
          select: {
            id: true,
            eventId: true,
            scheduleTemplateId: true,
            name: true,
            key: true,
            kind: true,
            order: true,
            status: true,
            // When the workbook's proposal was applied to it (2.45).
            workbookFilledAt: true,
          },
          orderBy: [{ eventId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        }),
    },
    {
      // A programme's rooms, the main room by its key (2.24).
      name: 'schedule-rooms',
      export: () =>
        db.scheduleRoom.findMany({
          select: { id: true, name: true, key: true, order: true, scheduleId: true },
          orderBy: [{ scheduleId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        }),
    },
    // The four item files keep their shape: filled from items now that the writers write them, an item's
    // id standing for the old row's and its template item's legacy key for the template part or service. An importer
    // of any supported version reads them as before.
    {
      name: 'programme-part-assignments',
      export: async () => {
        const items = await db.item.findMany({
          where: PART_ITEMS,
          select: {
            id: true,
            topic: true,
            note: true,
            hasConflict: true,
            name: true,
            section: true,
            track: true,
            trackOrder: true,
            order: true,
            durationMin: true,
            speakerLabel: true,
            readerLabel: true,
            eventId: true,
            presetId: true,
            assigneeId: true,
            assistantId: true,
            allowExternalSpeaker: true,
            externalSpeakerId: true,
            scheduleId: true,
            templateItemId: true,
            rooms: {
              select: {
                id: true,
                assigneeId: true,
                assistantId: true,
                externalSpeakerId: true,
                hasConflict: true,
                room: { select: { key: true, name: true, order: true } },
              },
            },
          },
          orderBy: { id: 'asc' },
        })
        // In the file's own key order: `partId` after `eventId`, as the old rows' columns came. A part's people are its
        // main room's (parallel rooms the writers write them on its rows alone), the file's shape unchanged; a part held in
        // several rooms is also a copy per other room, as older versions read it (2.24), under its row's id negated.
        return mainCopiesFirst(items.flatMap(asCopies)).map(({ templateItemId, eventId, presetId, ...item }) => {
          const { assigneeId, assistantId, allowExternalSpeaker, externalSpeakerId, scheduleId, ...head } = item
          return {
            ...head,
            eventId,
            partId: templateItemId ?? null,
            presetId,
            assigneeId,
            assistantId,
            allowExternalSpeaker,
            externalSpeakerId,
            scheduleId,
          }
        })
      },
    },
    {
      // Each part's room rows, with their people and conflict (2.24).
      name: 'programme-part-rooms',
      export: () =>
        db.itemRoom.findMany({
          where: { item: PART_ITEMS },
          select: {
            itemId: true,
            roomId: true,
            assigneeId: true,
            assistantId: true,
            externalSpeakerId: true,
            hasConflict: true,
          },
          orderBy: [{ itemId: 'asc' }, { roomId: 'asc' }],
        }),
    },
    {
      name: 'programme-part-assignment-allowed-roles',
      // `assignmentId` and `asKind` are the archive's frozen names: the item and its slot read back as the old kind.
      export: async () => {
        const rows = await db.itemAllowedRole.findMany({
          where: { item: PART_ITEMS },
          select: { itemId: true, roleId: true, slot: true },
        })
        return rows.map(r => ({ assignmentId: r.itemId, roleId: r.roleId, asKind: kindOfSlot(r.slot) }))
      },
    },
    {
      name: 'programme-service-role-assignments',
      export: async () => {
        const items = await db.item.findMany({
          where: SERVICE_ITEMS,
          select: {
            id: true,
            note: true,
            hasConflict: true,
            name: true,
            order: true,
            eventId: true,
            presetId: true,
            assigneeId: true,
            scheduleId: true,
            // A group or text holder, and whether it may take one (2.33).
            allowsGroup: true,
            allowsText: true,
            assigneeGroupId: true,
            assigneeText: true,
            templateItemId: true,
          },
          orderBy: [{ eventId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        })
        return items.map(({ templateItemId, presetId, assigneeId, scheduleId, ...head }) => ({
          ...head,
          servicePartId: templateItemId ?? null,
          presetId,
          assigneeId,
          scheduleId,
        }))
      },
    },
    {
      name: 'programme-service-role-assignment-allowed-roles',
      export: async () => {
        const rows = await db.itemAllowedRole.findMany({
          where: { item: SERVICE_ITEMS },
          select: { itemId: true, roleId: true },
        })
        return rows.map(r => ({ assignmentId: r.itemId, roleId: r.roleId }))
      },
    },
  ]
}

type ExportedRoomRow = {
  id: number
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  hasConflict: boolean
  room: { key: string | null; name: string | null; order: number }
}

/**
 * A part as `programme-part-assignments` writes it: its main room (asItsMainRoom), and for a part held in several rooms
 * a copy per other room, the shape older versions read (2.24): its row's people and conflict, the room as its track and
 * place, under the row's id negated (never an item's), which a 2.24 restore skips for `programme-part-rooms`.
 */
function asCopies<
  T extends { id: number; track: string; trackOrder: number | null; rooms: ExportedRoomRow[] } & RowPeopleOf,
>(item: T) {
  const main = asItsMainRoom(item)
  if (item.rooms.length < 2) return [main]
  // Each copy in its room, as copies were written: the room's name for track (« Salle principale » for an unnamed main
  // room), its place from 1.
  const placed = (row: ExportedRoomRow) => ({
    track: roomLabel({ name: row.room.name, isMain: row.room.key === 'main' }),
    trackOrder: row.room.order + 1,
  })
  const mainRow = item.rooms.find(row => row.room.key === 'main')
  const others = item.rooms
    .filter(row => row !== mainRow)
    .map(row => ({
      ...main,
      id: -row.id,
      ...placed(row),
      assigneeId: row.assigneeId,
      assistantId: row.assistantId,
      externalSpeakerId: row.externalSpeakerId,
      hasConflict: row.hasConflict,
    }))
  return [mainRow == null ? main : { ...main, ...placed(mainRow) }, ...others]
}

/**
 * The parts with every copy in another room after the rest, each in its order: an older version restores them in
 * file order, and a copy met before its main room's would name the meeting's still unnamed main room after itself.
 */
function mainCopiesFirst<T extends { trackOrder: number | null }>(parts: T[]) {
  const other = (part: T) => (part.trackOrder ?? 1) > 1
  return [...parts.filter(part => !other(part)), ...parts.filter(other)]
}

type RowPeopleOf = {
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  hasConflict: boolean
}
