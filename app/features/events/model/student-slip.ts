// The S-89 assignment slip a student takes away from the midweek meeting. Pure and client-safe: the route decides who may
// print it, and the document prints what this module says.

import { formatEventDate } from '~/shared/utils/event-time'
import { AttendanceKind } from './attendance-kind.type'
import type { EventPartRooms, PartRoomView } from './part-room-view'
import { ScheduleKind, ScheduleStatus } from './schedule.type'

interface SlipPerson {
  firstname: string | null
  lastname: string | null
}

/** A programme part as the event page reads it: the item, its room (track) and its people. */
export interface SlipPart {
  id: number
  name: string
  section: string
  order: number
  track: string
  trackOrder: number | null
  assigneeId: number | null
  assignee: SlipPerson | null
  assistant: SlipPerson | null
  externalSpeaker: unknown | null
  /** The part's kind: whether it offers the slip is the congregation's choice, in Réglages. */
  preset: { key: string; printsStudentSlip: boolean } | null
}

export interface SlipEvent {
  startDate: Date
  template: { attendanceKind: string } | null
  schedules: { kind: string; status: string }[]
  eventParts: SlipPart[]
}

/**
 * Whether a part gets an S-89 slip: a member given a part of a published midweek programme, whose kind offers the slip
 * (on for the seeded Bible reading, demonstration and student talk; any kind can be switched in Réglages). The
 * programme's own schedule decides, as it does for the share message; an external speaker has no slip.
 */
export function isStudentSlipPart(part: SlipPart, event: Omit<SlipEvent, 'eventParts'>): boolean {
  if (event.template?.attendanceKind !== AttendanceKind.Midweek) return false
  const programme = event.schedules.find(schedule => schedule.kind === ScheduleKind.Programme)
  if (programme?.status !== ScheduleStatus.Published) return false
  if (part.assigneeId == null || part.assignee == null || part.externalSpeaker != null) return false
  // Without a section the part has no number, on the programme or on the slip (the song, the prayer).
  if (part.section === '') return false
  // The kind's option alone decides: a part with no kind has no slip, whatever its section or name.
  return part.preset?.printsStudentSlip === true
}

type SlipRoom = Pick<
  PartRoomView,
  'itemId' | 'roomId' | 'room' | 'order' | 'assignee' | 'assistant' | 'externalSpeaker'
>

/** A part held in several rooms, as one of them prints it: that room's people, and its box on the form. */
export function slipPartInRoom<T extends SlipPart>(part: T, room: Omit<SlipRoom, 'itemId' | 'roomId'>): T {
  return {
    ...part,
    assignee: room.assignee,
    assistant: room.assistant,
    track: room.room,
    trackOrder: room.order + 1,
  }
}

/**
 * Every slip of a meeting, in the programme's order: the ones its page offers one by one. A part held in several rooms
 * prints one per room somebody of the congregation holds; its copies (`joined`) are not parts of their own.
 */
export function slipPartsOf<T extends SlipPart>(
  event: Omit<SlipEvent, 'eventParts'> & { eventParts: readonly T[] },
  { rooms, joined }: { rooms: Record<number, SlipRoom[]>; joined: EventPartRooms['joined'] },
): T[] {
  const parts = event.eventParts
  return parts
    .filter(part => !joined.includes(part.id))
    .flatMap(part => {
      const inRooms = rooms[part.id]
      if (inRooms == null) return isStudentSlipPart(part, event) ? [part] : []
      return inRooms.flatMap(room => {
        const item = parts.find(each => each.id === room.itemId)
        if (item == null || !isStudentSlipPart(item, event)) return []
        if (room.assignee == null || room.externalSpeaker != null) return []
        // A copy read before rooms stands for its room itself.
        return [room.roomId == null ? item : slipPartInRoom(item, room)]
      })
    })
}

const numberingKey = (part: SlipPart) => JSON.stringify([part.section, part.order, part.name])

/**
 * The part's number in the programme: its place among the parts of a named section, the song and the prayer (which have
 * no section) aside. A part held in several rooms is one part, so its copies share the number. Null for a part with no
 * section, which the programme does not number.
 *
 * Assumes the template's sections and order follow the printed workbook, which numbers the parts of its sections one
 * after another (Trésors 1 to 3, Ministère 4 to 6, Vie chrétienne from 7). A template that reorders them, or leaves a
 * numbered part without a section, prints a wrong number.
 */
export function slipPartNumber(parts: readonly SlipPart[], partId: number): number | null {
  const keys: string[] = []
  for (const part of parts) {
    if (part.section === '') continue
    const key = numberingKey(part)
    if (!keys.includes(key)) keys.push(key)
    if (part.id === partId) return keys.length
  }
  return null
}

/**
 * The room a part is given in, as the form's three boxes: 0 the main hall, 1 the second room, 2 the third. Null for a
 * fourth room, which the form has no box for.
 */
export function slipRoomIndex(part: SlipPart): number | null {
  if (part.track === '' || part.trackOrder === 1) return 0
  if (part.trackOrder === 2) return 1
  if (part.trackOrder === 3) return 2
  return null
}

export interface StudentSlip {
  name: string | null
  assistant: string | null
  date: string
  partNumber: number | null
  room: number | null
}

function fullName(person: SlipPerson | null): string | null {
  if (!person) return null
  return `${person.firstname ?? ''} ${person.lastname ?? ''}`.trim() || null
}

export function buildStudentSlip(args: {
  event: Pick<SlipEvent, 'startDate'>
  part: SlipPart
  parts: readonly SlipPart[]
  timezone: string
  locale: string
}): StudentSlip {
  const { event, part, parts, timezone, locale } = args
  return {
    name: fullName(part.assignee),
    assistant: fullName(part.assistant),
    date: formatEventDate(event.startDate, timezone, locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
    partNumber: slipPartNumber(parts, part.id),
    room: slipRoomIndex(part),
  }
}
