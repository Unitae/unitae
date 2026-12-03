import { dayNameInSentence } from '~/features/events/model/day-label'
import { dayInSameWeek } from '~/features/events/model/empty-meetings'
import {
  type ComingEvent,
  changeStart,
  type PlannedEvent,
  planRepetitionChange,
  type RepetitionTerms,
} from '~/features/events/model/repetition-change'
import type { RepetitionComing } from '~/features/events/server/repetition-events.queries'
import * as m from '~/i18n/paraglide/messages'
import { dayOf, isCalendarDay } from '~/shared/utils/calendar-day'
import { formatDay, shortDay } from '~/shared/utils/format-day'

/** The change as the form stands: the rhythm, the date, the box, and how many changes the person made. */
export interface ChangeDraft extends RepetitionTerms {
  from: string
  movePrepared: boolean
  changes: number
}

interface ChangeInput {
  coming: RepetitionComing
  kind: { wholeDays: boolean; durationDays: number }
  before: RepetitionTerms & { validFrom: string; validUntil: string | null }
  draft: ChangeDraft
  timeZone: string
  now: Date
}

export interface ChangeRow {
  key: string
  day: string
  /** « mer. 9 déc. » */
  when: string
  /** What the change does to it; what it is, while nothing changes. */
  what: string
  /** It goes or takes the new values: said in a stronger voice than what stays. */
  follows: boolean
}

const HOURS = /^([01]\d|2[0-3]):[0-5]\d$/

const shortWhen = (day: string) => formatDay(day, { weekday: 'short', day: 'numeric', month: 'short' })

/**
 * The list beside the form (board TourB-Repetition): each coming event from the date on and what the change does to it,
 * by the plan the save follows (planRepetitionChange), and the days deleted on purpose. Until something changes, or while
 * a date or an hour is being typed, only what each event is. And how many prepared events the box would move.
 */
export function changeRows(input: ChangeInput): { rows: ChangeRow[]; prepared: number } {
  const { coming, draft, before, kind } = input
  const ready =
    draft.changes > 0 &&
    isCalendarDay(draft.from) &&
    (kind.wholeDays || (HOURS.test(draft.startTime) && HOURS.test(draft.endTime)))
  const from = isCalendarDay(draft.from) ? draft.from : ''
  const listed = coming.events.filter(event => event.occurrenceDay >= from)
  const start = ready ? changeStart(before, draft.from, draft.weekDay).from : ''
  const plan = (movePrepared: boolean) =>
    ready
      ? planRepetitionChange({
          events: listed.filter(event => event.occurrenceDay >= start),
          taken: coming.taken,
          kind,
          after: draft,
          end: before.validUntil,
          movePrepared,
          timeZone: input.timeZone,
          now: input.now,
        })
      : []
  const planned = plan(draft.movePrepared)
  const outcomes = new Map(planned.map(event => [event.id, event]))
  const rows = listed.map(event => {
    const does = outcomes.get(event.id)
    const what = !ready ? isWhat(event) : does == null ? thatWeek(draft) : doesWhat(event, does, input)
    return row(`event-${event.id}`, dayOf(event.startDate, input.timeZone), what, does?.outcome === 'follows')
  })
  const deleted = coming.deleted
    .filter(day => day >= from)
    .map(day => row(`deleted-${day}`, day, m.repetitions_change_deleted(), false))
  const prepared = new Set(listed.filter(event => event.state === 'prepared').map(event => event.id))
  return {
    rows: [...rows, ...deleted].sort((a, b) => a.day.localeCompare(b.day)),
    prepared: plan(true).filter(event => event.moves && prepared.has(event.id)).length,
  }
}

const row = (key: string, day: string, what: string, follows: boolean): ChangeRow => ({
  key,
  day,
  when: shortWhen(day),
  what,
  follows,
})

/** What an event is, to its repetition; nothing for one as the job made it. */
function isWhat(event: ComingEvent): string {
  if (event.state === 'prepared') return m.repetitions_change_prepared()
  if (event.state === 'own') return m.repetitions_change_own()
  return event.state === 'counted' ? m.repetitions_change_counted() : ''
}

const thatWeek = (draft: ChangeDraft) =>
  m.repetitions_change_that_week({ day: dayNameInSentence(draft.weekDay), from: shortDay(draft.from, draft.from) })

const joined = (...words: string[]) => words.filter(word => word !== '').join(' · ')

function doesWhat(event: ComingEvent, plan: PlannedEvent, input: ChangeInput): string {
  switch (plan.outcome) {
    case 'own':
      return joined(isWhat(event), m.repetitions_change_keeps())
    case 'counted':
      return joined(isWhat(event), m.repetitions_change_fixed())
    case 'past':
      return joined(m.repetitions_change_past(), m.repetitions_change_fixed())
    case 'late':
      return joined(isWhat(event), m.repetitions_change_late(), m.repetitions_change_left())
    case 'end':
      return joined(
        isWhat(event),
        m.repetitions_change_end({ day: shortDay(input.before.validUntil ?? '', input.before.validUntil ?? '') }),
      )
    case 'left':
      return joined(m.repetitions_change_already_prepared(), m.repetitions_change_left())
    case 'dropped':
      return m.repetitions_change_dropped({ day: shortWhen(dayInSameWeek(plan.day, input.draft.weekDay)) })
    case 'follows':
      // « préparé → lun. 14 déc. »: the arrow already parts the two.
      if (plan.moves) return `${isWhat(event)} ${goesTo(event, plan, input)}`.trim()
      return joined(isWhat(event), m.repetitions_change_values())
  }
}

/** « → lun. 7 déc. », « → 10:00 – 11:30 », or both. */
function goesTo(event: ComingEvent, plan: PlannedEvent, { kind, draft, before, timeZone }: ChangeInput): string {
  const sameDay = plan.day === dayOf(event.startDate, timeZone)
  const sameHours = kind.wholeDays || (draft.startTime === before.startTime && draft.endTime === before.endTime)
  const hours = `${draft.startTime} – ${draft.endTime}`
  const to = sameDay ? hours : sameHours ? shortWhen(plan.day) : `${shortWhen(plan.day)}, ${hours}`
  return m.repetitions_change_moves({ to })
}
