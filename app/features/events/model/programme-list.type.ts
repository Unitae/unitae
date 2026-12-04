import type { ScheduleKind } from './schedule.type'

/** Who holds a schedule's one slot: a person, a group or a text (D13), as the chip names it. */
export type ScheduleHolder = { person: { firstname: string; lastname: string } } | { group: string } | { text: string }

/** A schedule as its chip on the list shows it: one the reader sees (maySeeSchedule), never another. */
export interface ScheduleChip {
  id: number
  /** Its own name; unnamed, the catalogue's (« Programme », « Services »). */
  name: string | null
  kind: ScheduleKind
  published: boolean
  /** Its slots, and how many have someone: a part held in several rooms is a slot in each. */
  total: number
  filled: number
  /** Assignments falling in an absence, for whoever may reassign them and only before the event; 0 otherwise. */
  absent: number
  /** Its one slot's holder, when it has exactly one and someone holds it. */
  holder: ScheduleHolder | null
  /** The reader may publish and withdraw it (D8): the bulk bar counts and acts on these only. */
  mayPublish: boolean
}

/** One event as the events list shows it: what it is, its schedules, and what the reader may do. */
export interface ProgrammeRowData {
  id: number
  name: string
  startDate: Date | string
  endDate: Date | string
  /** Whole days (D14): no hours, shown as a range at the top of its week (D66). */
  allDay: boolean
  kind: { id: number; name: string; color: string } | null
  /** Made by a repetition: the repeat marker. */
  repeated: boolean
  /** The schedules the reader sees, in their order. */
  schedules: ScheduleChip[]
  /** It holds no schedule at all, is not over, and the reader may add one: « Ajouter un planning » (D65). */
  canAddSchedule: boolean
  /** It holds no schedule and is not published yet (D46): only who may act on it sees it, marked « Brouillon ». */
  unpublished: boolean
  /** Not over, and holding something the reader may prepare: « À préparer » (D64). */
  toPrepare: boolean
  /** Ended: « Passés ». */
  over: boolean
  /** A meeting with no programme yet: bulk « Publier » leaves it out. */
  awaitingProgramme: boolean
  /** Change it (date, hours, kind) and open its editor. */
  canEdit: boolean
  /** Delete it: « Gérer », or its kind's own responsible (D54). */
  canDelete: boolean
  /** « Tout publier »: a schedule of the reader's is a draft, or the bare event is and they may publish it (D43, D52). */
  canRelease: boolean
  /** « Tout retirer »: a schedule of the reader's is published, or the bare event is. */
  canUnrelease: boolean
}
