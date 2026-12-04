import { EventStatus } from './event-status.type'
import { type EventPageRights, mayOpenEvent, maySeeSchedule } from './programme-access'
import type { ProgrammeRowData, ScheduleChip, ScheduleHolder } from './programme-list.type'
import { ScheduleKind, ScheduleStatus } from './schedule.type'

/** An event as the list query reads it. */
export interface ListedEvent {
  id: number
  name: string
  startDate: Date
  endDate: Date
  allDay: boolean
  status: string
  kind: { id: number; name: string; color: string } | null
  awaitingProgramme: boolean
  repeated: boolean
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
}

/**
 * An event's row on the events list for one reader, or null when they may not open it (a draft event, mayOpenEvent).
 * Its chips are the schedules they see (maySeeSchedule): a draft only for who may publish or fill it. Absences count
 * for who may reassign them, before the event only. « À préparer » (D64) holds what this reader can prepare: a draft
 * they may publish, a slot they may fill, someone absent they may replace, an event without schedules still to publish.
 * « Ajouter un planning » shows on an event holding no schedule at all, seen or not (D65), until it ends.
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
}): ProgrammeRowData | null {
  const pageRights: EventPageRights = {
    canEdit: rights.canEdit,
    canPublish: rights.canPublish,
    canAssign: rights.canAssignParts,
    canAssignService: rights.opensForDuties,
  }
  if (!mayOpenEvent(event.status, pageRights)) return null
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
  // An event holding no schedule publishes as a whole (D46): a draft one still waits, for who may publish it.
  const unpublished = schedules.length === 0 && event.status === EventStatus.Draft
  const toPrepare =
    !over &&
    ((unpublished && actions.canRelease) ||
      seen.some((schedule, index) => {
        const chip = chips[index] as ScheduleChip
        const fillable = fills(schedule) && (chip.filled < chip.total || chip.absent > 0)
        return fillable || (!chip.published && publishable.has(schedule.id))
      }))

  return {
    id: event.id,
    name: event.name,
    startDate: event.startDate,
    endDate: event.endDate,
    allDay: event.allDay,
    kind: event.kind,
    repeated: event.repeated,
    schedules: chips,
    canAddSchedule: schedules.length === 0 && mayAddSchedule && !over,
    unpublished,
    toPrepare,
    over,
    awaitingProgramme: event.awaitingProgramme,
    canEdit: rights.canEdit,
    canDelete: rights.canDelete,
    canRelease: actions.canRelease,
    canUnrelease: actions.canUnrelease,
  }
}
