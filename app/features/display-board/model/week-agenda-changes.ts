import type {
  WeekChange,
  WeekEventFact,
  WeekField,
  WeekInput,
  WeekRule,
} from '~/features/display-board/model/week-agenda.type'
import { addDays, daysBetween } from '~/shared/utils/calendar-day'
import { formatGroupName } from '~/shared/utils/format-group-name'

// The changes the Agenda hebdomadaire lists under its grid: what a repetition brings in the horizon, and what
// a linked event changes (moved, or different in its time, format or answers).

export const sameLines = (a: string[], b: string[]) => a.length === b.length && a.every((line, i) => line === b[i])

/** The lines of a field set, in their order. */
export const linesOf = (fields: WeekField[]) => fields.flatMap(field => field.lines)

/** The days of a weekday within [from, to], both ends included. */
function daysOnWeekday(weekDay: number, from: string, to: string): string[] {
  const days: string[] = []
  if (from > to) return days
  for (let day = from; daysBetween(day, to) >= 0; day = addDays(day, 1)) {
    if (new Date(`${day}T12:00:00Z`).getUTCDay() === weekDay) days.push(day)
  }
  return days
}

const groupNames = (rule: WeekRule) =>
  rule.audience.kind === 'groups' ? rule.audience.groups.map(g => formatGroupName(g.name)).join(', ') : null

/** The repetition that takes over from `rule` the day after it ends, if any. */
const successorOf = (rules: WeekRule[], rule: WeekRule): WeekRule | null =>
  rule.validUntil == null
    ? null
    : (rules.find(each => each.validFrom === addDays(rule.validUntil as string, 1)) ?? null)

/** The « none », « starts » and « ends » changes one repetition brings within the horizon. */
function ruleChanges(rule: WeekRule, input: WeekInput, horizonEnd: string, shown: WeekRule[]): WeekChange[] {
  const { today, occurrences } = input
  const linked = new Set(occurrences.map(o => `${o.ruleId}|${o.occurrenceDay}`))
  const changes: WeekChange[] = []
  if (rule.generatedUntil != null) {
    const from = [rule.validFrom, today].sort().at(-1) ?? today
    const to =
      [horizonEnd, rule.generatedUntil, rule.validUntil].filter((d): d is string => d != null).sort()[0] ?? horizonEnd
    for (const day of daysOnWeekday(rule.weekDay, from, to)) {
      if (!linked.has(`${rule.id}|${day}`)) changes.push({ kind: 'none', day, group: groupNames(rule) })
    }
  }
  if (rule.validFrom > today && rule.validFrom <= horizonEnd) {
    changes.push({
      kind: 'starts',
      startsOn: rule.validFrom,
      weekDay: rule.weekDay,
      time: rule.startTime,
      lines: linesOf(rule.fields),
      format: rule.format,
      group: groupNames(rule),
    })
  }
  const endsInHorizon = rule.validUntil != null && rule.validUntil >= today && rule.validUntil <= horizonEnd
  if (endsInHorizon && successorOf(shown, rule) == null) {
    changes.push({ kind: 'ends', endsOn: rule.validUntil as string, weekDay: rule.weekDay, group: groupNames(rule) })
  }
  return changes
}

/** The change a linked event brings to its repetition, if any: moved, or changed in its time, format or answers. */
function factChange(fact: WeekEventFact, rule: WeekRule): WeekChange | null {
  const moved = fact.day !== fact.occurrenceDay
  const timeChanged = (fact.startTime ?? null) !== (rule.startTime ?? null)
  const formatChanged = fact.format !== rule.format
  const fieldsChanged = !sameLines(linesOf(fact.fields), linesOf(rule.fields))
  if (!moved && !timeChanged && !formatChanged && !fieldsChanged) return null
  const group = groupNames(rule)
  if (moved) {
    return {
      kind: 'moved',
      day: fact.occurrenceDay,
      toDay: fact.day,
      time: fact.startTime,
      lines: linesOf(fact.fields),
      format: fact.format,
      group,
    }
  }
  return {
    kind: 'changed',
    day: fact.occurrenceDay,
    time: fact.startTime,
    lines: linesOf(fact.fields),
    format: fact.format,
    from: { time: rule.startTime, lines: linesOf(rule.fields), format: rule.format },
    group,
  }
}

/** The one-time changes within the horizon, and the changes of repetitions starting or ending in it. */
export function changesOf(input: WeekInput, horizonEnd: string, shown: WeekRule[]): WeekChange[] {
  const { today, facts } = input
  const changes = shown.flatMap(rule => ruleChanges(rule, input, horizonEnd, shown))
  const byId = new Map(shown.map(rule => [rule.id, rule]))
  for (const fact of facts) {
    const rule = byId.get(fact.ruleId)
    if (rule == null || fact.occurrenceDay < today || fact.occurrenceDay > horizonEnd) continue
    const change = factChange(fact, rule)
    if (change != null) changes.push(change)
  }
  const dayOf = (change: WeekChange) =>
    change.kind === 'starts' ? change.startsOn : change.kind === 'ends' ? change.endsOn : change.day
  return changes.sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || a.kind.localeCompare(b.kind))
}
