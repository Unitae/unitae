import * as m from '~/i18n/paraglide/messages'

/** One of a programme template's rooms: the main room's name stays null until someone names it. */
export interface PartRoom {
  id: number
  name: string | null
  isMain: boolean
}

/** What a schedule template part can be put in: the template's sections, and its rooms, the main room first. */
export interface PartPlaces {
  sections: string[]
  rooms: PartRoom[]
}

/** Someone holding a meeting part's room, as the confirmation names them (`isMale` picks the French agreement). */
export interface RoomHolder {
  name: string
  isMale: boolean | null
}

/**
 * A meeting part's place on « Modifier le planning » (design « TourA-Salles-Planning »): its rooms, who holds each, and
 * whether it is one of an older meeting's copies (an item per room), whose « Salle » stays a field until they merge.
 */
export interface MeetingPartPlace {
  roomIds: number[]
  holders: Record<number, RoomHolder[]>
  copy: boolean
}

/** A meeting programme's rooms, its parts' places, and whether it is published (who a change frees is then told). */
export interface MeetingPlaces {
  rooms: PartRoom[]
  parts: Record<number, MeetingPartPlace>
  published: boolean
}

/** A room as the page writes it: an unnamed main room is « Salle principale », in the reader's language. */
export const roomLabel = (room: { name: string | null; isMain: boolean }) =>
  room.name ?? (room.isMain ? m.settings_schedule_templates_main_hall() : '')

/**
 * What a schedule template part's section picker offers, and the order the form sends. The sections, plus the one a
 * new part was drafted in (« Ajouter une section »). The order is sent only while the part stays in the section it
 * was opened in (a new part's place in the list); moved, the server puts it at the end of where it goes.
 */
export function placeChoices(places: PartPlaces, opened: { section: string; order: number | null }, chosen: string) {
  const sections =
    opened.section !== '' && !places.sections.includes(opened.section)
      ? [...places.sections, opened.section]
      : places.sections
  return { sections, order: chosen === opened.section && opened.order != null ? String(opened.order) : '' }
}

/**
 * The rooms « Où » holds a part in: the main room alone for the whole congregation; the main room and the rooms ticked
 * when in parallel (decided 2026-11-25: the main room always takes part). In the rooms' order; a room gone is left out.
 */
export function roomsAfterWhere(rooms: readonly PartRoom[], parallel: boolean, ticked: readonly number[]): number[] {
  return rooms.filter(room => room.isMain || (parallel && ticked.includes(room.id))).map(room => room.id)
}

/** The rooms a save takes a part out of (what the confirmation names); none for a new part. */
export function roomsTakenAway(
  rooms: readonly PartRoom[],
  before: readonly number[] | null,
  after: readonly number[],
): PartRoom[] {
  if (before == null) return []
  return rooms.filter(room => before.includes(room.id) && !after.includes(room.id))
}

/**
 * The confirmation's body when a meeting part leaves rooms someone holds (design « TourA-Salles-Planning », the
 * wording decided 2026-11-28): who is assigned there, and, on a published schedule only, that they will be told their
 * assignment is cancelled. Null when nobody holds them: the rooms are left without a question.
 */
export function heldRoomsBody(holders: readonly RoomHolder[], published: boolean, locale: string): string | null {
  if (holders.length === 0) return null
  const one = holders.length === 1 ? holders[0] : undefined
  // French agrees with the person; the masculine stands for several people, and for one whose sex is not known.
  const feminine = one?.isMale === false
  const held =
    one == null
      ? m.programs_edit_part_where_held_many({
          names: new Intl.ListFormat(locale, { type: 'conjunction' }).format(holders.map(each => each.name)),
        })
      : feminine
        ? m.programs_edit_part_where_held_one_f({ name: one.name })
        : m.programs_edit_part_where_held_one_m({ name: one.name })
  if (!published) return held
  const told =
    one == null
      ? m.programs_edit_part_where_notified_many()
      : feminine
        ? m.programs_edit_part_where_notified_one_f()
        : m.programs_edit_part_where_notified_one_m()
  return `${held} ${told}`
}
