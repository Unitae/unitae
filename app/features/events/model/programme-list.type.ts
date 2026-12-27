import type { ScheduleKind } from './schedule.type'

/** Who holds a schedule's one slot: a person, a group or a text, as the chip names it. */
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
  /** The reader may publish and withdraw it: the bulk bar counts and acts on these only. */
  mayPublish: boolean
}

/** One event as the events list shows it: what it is, its schedules, and what the reader may do. */
export interface ProgrammeRowData {
  id: number
  name: string
  startDate: Date | string
  endDate: Date | string
  /** Whole days: no hours, shown as a range at the top of its week. */
  allDay: boolean
  kind: { id: number; name: string; color: string } | null
  /** Made by a repetition: the repeat marker. */
  repeated: boolean
  /** The schedules the reader sees, in their order. */
  schedules: ScheduleChip[]
  /** It holds no schedule at all, is not over, and the reader may add one: « Ajouter un planning ». */
  canAddSchedule: boolean
  /** Not over, and holding something the reader may prepare: « À préparer ». */
  toPrepare: boolean
  /** Ended: « Passés ». */
  over: boolean
  /** A meeting with no programme yet: bulk « Publier » leaves it out. */
  awaitingProgramme: boolean
  /**
   * The workbook link on a midweek meeting's row: its programme's planning page, with the proposal asked for. `fill`
   * offers « Remplir avec le cahier » (on hover); `validate` offers « Cahier à valider », always visible, when the type
   * proposes the workbook. Null when no link is offered.
   */
  workbook: { scheduleId: number; state: 'fill' | 'validate' } | null
  /** A published midweek programme whose parts the reader may fill: its S-89 slips are theirs to print, if it has any. */
  printsSlips: boolean
  /** Change it (date, hours, kind) and open its editor. */
  canEdit: boolean
  /** Delete it: « Gérer », or its kind's own responsible. */
  canDelete: boolean
  /** « Tout publier »: a schedule of the reader's is a draft, or the bare event is and they may publish it. */
  canRelease: boolean
  /** « Tout retirer »: a schedule of the reader's is published, or the bare event is. */
  canUnrelease: boolean
}

/** Whether a row can be ticked: the selection offers the reader something to do with it. */
export function isSelectableRow(row: ProgrammeRowData): boolean {
  return row.canEdit || row.canRelease || row.canUnrelease || row.printsSlips
}
