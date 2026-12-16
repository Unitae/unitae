import type { AttendanceKind } from '~/features/events/model/attendance-kind.type'
import { type HabitRule, heldOn, hoursOn } from '~/features/events/model/kind-habit'
import { addDays } from '~/shared/utils/calendar-day'

/** A type whose meetings can be added from the attendance page: counted, with its repetitions for their hours. */
export interface AddableKind {
  id: number
  name: string
  attendanceKind: AttendanceKind
  /** Its events last whole days: no hours to give. */
  wholeDays: boolean
  rules: HabitRule[]
}

/**
 * What « Ajouter » on a week without a meeting of `kind` starts from: the type of that kind whose repetition held that
 * week, on the day it held it; else the one with a repetition at another time, on its weekday; else the first type of
 * that kind on the Monday. Null when no type counts that kind.
 */
export function suggestedMeeting(
  kinds: readonly AddableKind[],
  kind: AttendanceKind,
  monday: string,
): { templateId: number; day: string } | null {
  const ofKind = kinds.filter(candidate => candidate.attendanceKind === kind)
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index))
  // The repetition held that week first, else the one closest in time (a week before the congregation repeated it).
  for (const found of [heldOn, hoursOn]) {
    for (const candidate of ofKind) {
      const day = days.find(day => found(candidate.rules, day) != null)
      if (day != null) return { templateId: candidate.id, day }
    }
  }
  const [first] = ofKind
  return first ? { templateId: first.id, day: monday } : null
}

/** What « Ajouter une réunion » shows under its fields when the meeting is refused. */
export interface AddMeetingRefusal {
  errors: Partial<Record<'templateId' | 'day' | 'startTime' | 'endTime', string>>
}

/** What became of « Supprimer la réunion », for the panel to say. */
export type RemoveMeetingResult = { ok: true } | { ok: false; message: string }
