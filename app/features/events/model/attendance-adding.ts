import type { AttendanceKind } from '~/features/events/model/attendance-kind.type'
import { closestOn, type HabitRule } from '~/features/events/model/kind-habit'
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
 * What "Add" on a week without a meeting of `kind` starts from: the type of that kind whose repetition held that week,
 * on the day it held it; else the day of the week whose repetition is closest in time (a week before the congregation
 * repeated it, or after it stopped); else the first type of that kind on the Monday. Null when no type counts that kind.
 */
export function suggestedMeeting(
  kinds: readonly AddableKind[],
  kind: AttendanceKind,
  monday: string,
): { templateId: number; day: string } | null {
  const ofKind = kinds.filter(candidate => candidate.attendanceKind === kind)
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index))
  // The day of the week whose repetition is closest in time, of any type of that kind: held that week (0) first.
  let best: { templateId: number; day: string; distance: number } | null = null
  for (const candidate of ofKind) {
    for (const day of days) {
      const closest = closestOn(candidate.rules, day)
      if (closest != null && (best == null || closest.distance < best.distance)) {
        best = { templateId: candidate.id, day, distance: closest.distance }
      }
    }
  }
  if (best != null) return { templateId: best.templateId, day: best.day }
  const [first] = ofKind
  return first ? { templateId: first.id, day: monday } : null
}

/** What "Add a meeting" shows under its fields when the meeting is refused. */
export interface AddMeetingRefusal {
  errors: Partial<Record<'templateId' | 'day' | 'startTime' | 'endTime', string>>
  /** The type already has a meeting that day: where to open it. */
  existing?: string
}

/** Whether "Remove this meeting" removed it; the layout says what became of it, through the session. */
export interface RemoveMeetingResult {
  ok: boolean
}
