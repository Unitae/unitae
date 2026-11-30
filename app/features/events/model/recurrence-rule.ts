import { type EventKindDays, eventDatesOf } from '~/features/events/model/event-days'
import { addDays, dayOf } from '~/shared/utils/calendar-day'

/** A repetition as the job reads it (spec D55): its weekday, its hours and the days it is in force. */
export interface RuleTerms {
  id: number
  /** 0 = Sunday, as on the kinds. */
  weekDay: number
  startTime: string
  endTime: string
  /** Local days `YYYY-MM-DD`, inclusive; no end when open-ended. */
  validFrom: string
  validUntil: string | null
}

/** What a kind still says about its repetition until « Répétitions » sets it (7d-2): its weekday and hours. */
export interface KindRecurrence {
  weekDay: number | null
  startTime: string
  endTime: string
  generatedUntil: string | null
}

/** What keeping a kind's repetition in step with it takes: at most one of these. */
export interface RuleChange {
  create?: Omit<RuleTerms, 'id' | 'validUntil'> & { generatedUntil: string | null }
  update?: Pick<RuleTerms, 'id' | 'weekDay' | 'startTime' | 'endTime'>
  end?: { id: number; validUntil: string }
  remove?: { id: number }
}

const inForce = (rule: Pick<RuleTerms, 'validUntil'>, today: string) =>
  rule.validUntil == null || rule.validUntil >= today

/**
 * Keeps a kind's repetition in step with its weekday and hours, which Réglages still sets: a recurring kind with none in
 * force gets one, the first ever starting on its first event (the backfill, spec §7) and a later one today; one in force
 * follows the kind's day and hours in place; a kind no longer recurring ends it the day before, or drops one that never
 * began. A kind holding several repetitions in force is « Répétitions »' to change (7d-2), never this.
 */
export function planKindRule(input: {
  kind: KindRecurrence
  rules: RuleTerms[]
  today: string
  /** The local day of the kind's first event, read for its first repetition only. */
  firstEventDay: string | null
}): RuleChange {
  const { kind, today } = input
  const current = input.rules.filter(rule => inForce(rule, today))
  if (current.length > 1) return {}
  const [rule] = current
  if (kind.weekDay == null) {
    if (rule == null) return {}
    const yesterday = addDays(today, -1)
    return rule.validFrom > yesterday ? { remove: { id: rule.id } } : { end: { id: rule.id, validUntil: yesterday } }
  }
  if (rule == null) {
    const first = input.rules.length === 0 && input.firstEventDay != null && input.firstEventDay < today
    return {
      create: {
        weekDay: kind.weekDay,
        startTime: kind.startTime,
        endTime: kind.endTime,
        validFrom: first ? (input.firstEventDay as string) : today,
        generatedUntil: kind.generatedUntil,
      },
    }
  }
  if (rule.weekDay === kind.weekDay && rule.startTime === kind.startTime && rule.endTime === kind.endTime) return {}
  return { update: { id: rule.id, weekDay: kind.weekDay, startTime: kind.startTime, endTime: kind.endTime } }
}

/** The days the job may create a repetition's events on: the horizon, within its validity. Null once nothing is left. */
export function ruleWindow(
  rule: Pick<RuleTerms, 'validFrom' | 'validUntil'>,
  today: string,
  horizon: string,
): { from: string; to: string } | null {
  const from = rule.validFrom > today ? rule.validFrom : today
  const to = rule.validUntil != null && rule.validUntil < horizon ? rule.validUntil : horizon
  return from > to ? null : { from, to }
}

/** The weekday of a local day, 0 = Sunday. */
function weekdayOf(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay()
}

export interface EventToLink {
  id: number
  startDate: Date
  endDate: Date
  allDay?: boolean
}

/**
 * Which of a kind's unlinked events stand for an occurrence of its repetition: those on its weekday within its validity,
 * one per day (the lowest id, an occurrence already `held` keeping its own), each with its local day. One that does not
 * sit at the repetition's hours, or over its kind's days, was changed on its own (D21) and is marked so.
 */
export function planOccurrenceLinks(input: {
  events: EventToLink[]
  rule: Omit<RuleTerms, 'id'>
  kind: EventKindDays
  timeZone: string
  held: ReadonlySet<string>
}): { id: number; occurrenceDay: string; changedOnce: boolean }[] {
  const { rule, timeZone } = input
  const terms = { ...input.kind, startTime: rule.startTime, endTime: rule.endTime }
  const taken = new Set(input.held)
  const links: { id: number; occurrenceDay: string; changedOnce: boolean }[] = []
  for (const event of [...input.events].sort((a, b) => a.id - b.id)) {
    const day = dayOf(event.startDate, timeZone)
    if (weekdayOf(day) !== rule.weekDay || day < rule.validFrom || (rule.validUntil != null && day > rule.validUntil)) {
      continue
    }
    if (taken.has(day)) continue
    taken.add(day)
    const expected = eventDatesOf(terms, day, timeZone)
    const changedOnce =
      expected.startDate.getTime() !== event.startDate.getTime() ||
      expected.endDate.getTime() !== event.endDate.getTime() ||
      expected.allDay !== (event.allDay ?? false)
    links.push({ id: event.id, occurrenceDay: day, changedOnce })
  }
  return links.sort((a, b) => a.occurrenceDay.localeCompare(b.occurrenceDay))
}
