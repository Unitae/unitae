import { workbookListLinkOf } from '~/features/workbook'
import { type EventPageRights, maySeeSchedule } from './programme-access'
import type { ProgrammeRowData, ScheduleChip, ScheduleHolder } from './programme-list.type'
import { ScheduleKind, ScheduleStatus } from './schedule.type'

/** An event as the list query reads it. */
export interface ListedEvent {
  id: number
  name: string
  startDate: Date
  endDate: Date
  allDay: boolean
  kind: { id: number; name: string; color: string } | null
  awaitingProgramme: boolean
  repeated: boolean
  /** A midweek meeting. */
  midweek: boolean
  /** A kept workbook holds the week of the meeting. */
  workbookCovered: boolean
  /** Its type proposes the workbook on creation. */
  proposesWorkbook: boolean
}

/** One of its schedules with its slots, every one of them: the row decides which the reader sees. */
export interface ListedSchedule {
  id: number
  name: string | null
  kind: string
  status: string
  slots: { total: number; filled: number; flagged: number }
  /** Its first slot's holder, when held. */
  holder: ScheduleHolder | null
  /** When the workbook's proposal was applied to it; null until then. */
  workbookFilledAt: Date | null
}

/** The reader's rights on the event, as the screens that list events read them (scheduleRightsFor). */
export interface ListRights {
  canEdit: boolean
  canDelete: boolean
  canPublish: boolean
  canAssignParts: boolean
  canAssignServices: boolean
  opensForDuties: boolean
  fillsDuties: readonly number[]
  /**
   * Whether the reader may change the event's programme (« Gérer », or its template's responsible): what « Modifier le
   * planning », where the workbook is filled, asks. « Attribuer » alone does not.
   */
  changesProgramme: boolean
}

/**
 * An event's row on the events list for one reader (every event they may see is listed). Its chips are the
 * schedules they see (maySeeSchedule): a draft only for who may publish or fill it. Absences count for who may reassign
 * them, before the event only. « À préparer » holds what this reader can prepare: a draft they may publish, a slot
 * they may fill, someone absent they may replace. « Ajouter un planning » shows on an event holding no schedule at all,
 * seen or not, until it ends.
 */
export function listRow({
  event,
  schedules,
  rights,
  publishable,
  mayAddSchedule,
  actions,
  now,
}: {
  event: ListedEvent
  schedules: readonly ListedSchedule[]
  rights: ListRights
  /** The schedules the reader may publish (publishableScheduleIds). */
  publishable: ReadonlySet<number>
  /** The reader may add a schedule to some event: « Gérer », or a schedule template's responsible. */
  mayAddSchedule: boolean
  actions: { canRelease: boolean; canUnrelease: boolean }
  now: Date
}): ProgrammeRowData {
  const pageRights: EventPageRights = {
    canEdit: rights.canEdit,
    canPublish: rights.canPublish,
    canAssign: rights.canAssignParts,
    canAssignService: rights.opensForDuties,
  }
  // A duties schedule is each its own responsible's: a meeting may hold several.
  const fills = (schedule: ListedSchedule) =>
    schedule.kind === ScheduleKind.Programme
      ? rights.canAssignParts
      : rights.canAssignServices || rights.fillsDuties.includes(schedule.id)
  const ahead = event.startDate >= now
  const over = event.endDate < now
  const seen = schedules.filter(schedule =>
    maySeeSchedule(schedule, pageRights, schedule.kind === ScheduleKind.Duty ? fills(schedule) : undefined),
  )
  const chips: ScheduleChip[] = seen.map(schedule => {
    const { total, filled, flagged } = schedule.slots
    return {
      id: schedule.id,
      name: schedule.name,
      kind: schedule.kind as ScheduleKind,
      published: schedule.status === ScheduleStatus.Published,
      total,
      filled,
      absent: ahead && fills(schedule) ? flagged : 0,
      holder: total === 1 && filled === 1 ? schedule.holder : null,
      mayPublish: publishable.has(schedule.id),
    }
  })
  // An event holding no schedule has nothing to publish: only its schedules are prepared.
  const toPrepare =
    !over &&
    seen.some((schedule, index) => {
      const chip = chips[index] as ScheduleChip
      const fillable = fills(schedule) && (chip.filled < chip.total || chip.absent > 0)
      return fillable || (!chip.published && publishable.has(schedule.id))
    })
  // The workbook link goes to the event's programme, the one schedule of its kind (at most one per event).
  const programme = schedules.find(schedule => schedule.kind === ScheduleKind.Programme) ?? null
  const workbook = workbookListLinkOf({
    midweek: event.midweek,
    covered: event.workbookCovered,
    proposesWorkbook: event.proposesWorkbook,
    programme:
      programme == null ? null : { filled: programme.workbookFilledAt != null, mayChange: rights.changesProgramme },
  })

  return {
    id: event.id,
    name: event.name,
    startDate: event.startDate,
    endDate: event.endDate,
    allDay: event.allDay,
    kind: event.kind,
    repeated: event.repeated,
    schedules: chips,
    workbook: workbook !== 'none' && programme != null ? { scheduleId: programme.id, state: workbook } : null,
    canAddSchedule: schedules.length === 0 && mayAddSchedule && !over,
    toPrepare,
    over,
    awaitingProgramme: event.awaitingProgramme,
    printsSlips: event.midweek && rights.canAssignParts && programme?.status === ScheduleStatus.Published,
    canEdit: rights.canEdit,
    canDelete: rights.canDelete,
    canRelease: actions.canRelease,
    canUnrelease: actions.canUnrelease,
  }
}
