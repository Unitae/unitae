import { dayInSameWeek } from '~/features/events/model/empty-meetings'
import { daysOnWeekday } from '~/features/events/model/programme-dates'
import type { ComingEvent } from '~/features/events/model/repetition-change'
import { isUntouched } from '~/features/events/model/untouched-event'
import type { TransactionClient } from '~/shared/infra/db.server'
import { addDays, startOfDay } from '~/shared/utils/calendar-day'

interface Dates {
  startDate: Date
  endDate: Date
  allDay: boolean
}

/**
 * A repetition's events standing for a day from `from` on, each with what it is to it (untouched, prepared, changed on its
 * own, counted); and its kind's events no repetition holds, near enough for one of them to go there.
 */
export async function comingEvents(
  db: TransactionClient,
  kindId: number,
  ruleId: number,
  from: string,
  { congregationId, timeZone }: { congregationId: number; timeZone: string },
): Promise<{ events: (ComingEvent & { name: string })[]; taken: Dates[] }> {
  const [rows, taken] = await Promise.all([
    db.event.findMany({
      where: { recurrenceRuleId: ruleId, congregationId, occurrenceDay: { gte: from } },
      orderBy: [{ occurrenceDay: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        startDate: true,
        endDate: true,
        allDay: true,
        occurrenceDay: true,
        origin: true,
        changedOnce: true,
        contentChangedAt: true,
        attendance: { select: { id: true } },
      },
    }),
    db.event.findMany({
      // An event goes to a day of its own week: none before the week of `from` matters.
      where: {
        templateId: kindId,
        congregationId,
        recurrenceRuleId: null,
        startDate: { gte: startOfDay(addDays(from, -7), timeZone) },
      },
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
      select: { startDate: true, endDate: true, allDay: true },
    }),
  ])
  const events = rows.map(row => {
    const { id, name, startDate, endDate, allDay } = row
    const state: ComingEvent['state'] =
      row.attendance != null ? 'counted' : row.changedOnce ? 'own' : isUntouched(row) ? 'untouched' : 'prepared'
    return { id, name, startDate, endDate, allDay, occurrenceDay: row.occurrenceDay ?? '', state }
  })
  return { events, taken }
}

/** What the form lists beside a repetition: its coming events, and the days it made that were deleted since. */
export interface RepetitionComing {
  events: ComingEvent[]
  taken: Dates[]
  deleted: string[]
}

/**
 * A repetition's coming events from `from` on, as its form lists them. A day of its weekday up to its mark in a week
 * without its event was deleted on purpose, and never comes back (§5.6). Nothing for a repetition of another congregation.
 */
export async function repetitionComing(
  db: TransactionClient,
  ruleId: number,
  from: string,
  ctx: { congregationId: number; timeZone: string },
): Promise<RepetitionComing> {
  const rule = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId: ctx.congregationId },
    select: {
      eventKindId: true,
      weekDay: true,
      validFrom: true,
      validUntil: true,
      generatedUntil: true,
      // biome-ignore lint/style/useNamingConvention: the relation count key of Prisma
      eventKind: { select: { generatedUntil: true, _count: { select: { rules: true } } } },
    },
  })
  if (rule == null) return { events: [], taken: [], deleted: [] }
  const { events, taken } = await comingEvents(db, rule.eventKindId, ruleId, from, ctx)
  // The kind's only repetition ever shares its mark (extendTemplate).
  const shared = rule.eventKind._count.rules === 1 ? rule.eventKind.generatedUntil : null
  const marks = [rule.generatedUntil, shared].filter(mark => mark != null).sort()
  const made = marks.at(-1)
  const first = from < rule.validFrom ? rule.validFrom : from
  const last = made == null ? null : rule.validUntil != null && rule.validUntil < made ? rule.validUntil : made
  const weeks = await weeksStood(db, { id: ruleId, ...rule }, first, ctx.congregationId)
  const deleted =
    last == null ? [] : daysOnWeekday(rule.weekDay, first, last).filter(day => !weeks.has(dayInSameWeek(day, 0)))
  return { events: events.map(({ name: _name, ...event }) => event), taken, deleted }
}

/**
 * The weeks, by their Sunday, that have the repetition's event from that of `first` on: its own, whatever its day, and one
 * the repetition it took over left standing for a day past its end (with counts, or begun: planRepetitionChange).
 */
async function weeksStood(
  db: TransactionClient,
  rule: { id: number; eventKindId: number; validFrom: string },
  first: string,
  congregationId: number,
): Promise<Set<string>> {
  const rows = await db.event.findMany({
    where: {
      congregationId,
      occurrenceDay: { gte: dayInSameWeek(first, 1) },
      OR: [
        { recurrenceRuleId: rule.id },
        {
          recurrenceRule: { eventKindId: rule.eventKindId, validUntil: addDays(rule.validFrom, -1) },
          occurrenceDay: { gte: rule.validFrom },
        },
      ],
    },
    select: { occurrenceDay: true },
  })
  return new Set(rows.flatMap(row => (row.occurrenceDay == null ? [] : [dayInSameWeek(row.occurrenceDay, 0)])))
}
