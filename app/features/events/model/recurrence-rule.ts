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

/** What a kind still says about its repetition while it carries a weekday and hours of its own: those. */
export interface KindRecurrence {
  weekDay: number | null
  startTime: string
  endTime: string
  generatedUntil: string | null
}

/** What keeping a kind's repetition in step with it takes: one change, or none. */
export type RuleChange =
  | { kind: 'create'; rule: Omit<RuleTerms, 'id' | 'validUntil'> & { generatedUntil: string | null } }
  | { kind: 'update'; rule: Pick<RuleTerms, 'id' | 'weekDay' | 'startTime' | 'endTime'> }
  | { kind: 'end'; id: number; validUntil: string }
  | { kind: 'remove'; id: number }
  | null

/** Whether a repetition is still in force on `today`: open-ended, or ending on it or later. */
export const inForce = (rule: Pick<RuleTerms, 'validUntil'>, today: string) =>
  rule.validUntil == null || rule.validUntil >= today

/** Whether a local day falls within a repetition's validity, both ends included (D20). */
export const withinValidity = (rule: Pick<RuleTerms, 'validFrom' | 'validUntil'>, day: string) =>
  day >= rule.validFrom && (rule.validUntil == null || day <= rule.validUntil)

const HOURS = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * Why a kind cannot be given a repetition, null when it can: a weekday other than 0 to 6, or hours that are not HH:MM on
 * a kind of hours (a whole-days kind has none). A restored archive or a hand edit can carry either; the job and a restore
 * skip such a kind and name it, never failing the congregation's other kinds.
 */
export function unreadableKind(kind: KindRecurrence & { wholeDays: boolean }): 'weekday' | 'hours' | null {
  if (kind.weekDay == null) return null
  if (!Number.isInteger(kind.weekDay) || kind.weekDay < 0 || kind.weekDay > 6) return 'weekday'
  if (!kind.wholeDays && !(HOURS.test(kind.startTime) && HOURS.test(kind.endTime))) return 'hours'
  return null
}

/**
 * Keeps a kind's repetition in step with its weekday and hours, which Réglages still sets: a recurring kind with none in
 * force gets one, the first ever starting on its earliest past event (the backfill, spec §7), else today, and a later one
 * today; one in force follows the kind's day and hours in place; a kind no longer recurring ends it the day before, or
 * drops one that never began. A kind holding several repetitions in force is never changed here.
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
  if (current.length > 1) return null
  const [rule] = current
  if (kind.weekDay == null) {
    if (rule == null) return null
    const yesterday = addDays(today, -1)
    return rule.validFrom > yesterday
      ? { kind: 'remove', id: rule.id }
      : { kind: 'end', id: rule.id, validUntil: yesterday }
  }
  if (rule == null) {
    const first = input.rules.length === 0 && input.firstEventDay != null && input.firstEventDay < today
    return {
      kind: 'create',
      rule: {
        weekDay: kind.weekDay,
        startTime: kind.startTime,
        endTime: kind.endTime,
        validFrom: first ? (input.firstEventDay as string) : today,
        generatedUntil: kind.generatedUntil,
      },
    }
  }
  if (rule.weekDay === kind.weekDay && rule.startTime === kind.startTime && rule.endTime === kind.endTime) return null
  return {
    kind: 'update',
    rule: { id: rule.id, weekDay: kind.weekDay, startTime: kind.startTime, endTime: kind.endTime },
  }
}

/** The weekday of a local day, 0 = Sunday. */
function weekdayOf(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay()
}

/**
 * Whether a repetition's hours cannot be read, so it plans nothing and links nothing: not HH:MM, on a kind of hours (a
 * whole-days one has none to read). A restored archive can carry any text.
 */
export function unreadableRule(rule: Pick<RuleTerms, 'startTime' | 'endTime'>, kind: { wholeDays: boolean }): boolean {
  return !kind.wholeDays && !(HOURS.test(rule.startTime) && HOURS.test(rule.endTime))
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
 * sit at the repetition's hours, or over its kind's days, was changed on its own (D21) and is marked so — unless
 * `exactHoursOnly`: another repetition of the kind shares the weekday, so which one such an event stands for cannot be
 * told, and it stays unlinked.
 */
export function planOccurrenceLinks(input: {
  events: EventToLink[]
  rule: Omit<RuleTerms, 'id'>
  kind: EventKindDays
  timeZone: string
  held: ReadonlySet<string>
  exactHoursOnly?: boolean
}): { id: number; occurrenceDay: string; changedOnce: boolean }[] {
  const { rule, timeZone } = input
  const terms = { ...input.kind, startTime: rule.startTime, endTime: rule.endTime }
  const taken = new Set(input.held)
  const links: { id: number; occurrenceDay: string; changedOnce: boolean }[] = []
  for (const event of [...input.events].sort((a, b) => a.id - b.id)) {
    const day = dayOf(event.startDate, timeZone)
    if (weekdayOf(day) !== rule.weekDay || !withinValidity(rule, day)) continue
    if (taken.has(day)) continue
    const expected = eventDatesOf(terms, day, timeZone)
    const changedOnce =
      expected.startDate.getTime() !== event.startDate.getTime() ||
      expected.endDate.getTime() !== event.endDate.getTime() ||
      expected.allDay !== (event.allDay ?? false)
    if (changedOnce && input.exactHoursOnly) continue
    taken.add(day)
    links.push({ id: event.id, occurrenceDay: day, changedOnce })
  }
  return links.sort((a, b) => a.occurrenceDay.localeCompare(b.occurrenceDay))
}
