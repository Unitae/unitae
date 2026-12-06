import type { BoardPerson } from '~/features/display-board/model/board-roster'
import { addDays, daysBetween } from '~/shared/utils/calendar-day'

// The « Agenda hebdomadaire » (spec event-documents §4.3): the repetitions in force today, as a grid of weekday × part
// of the day, with the changes to come and the one-time changes within the horizon. The screen and the printed sheet
// draw the plan this file makes, so they cannot differ (only the viewer's own marks differ, and only on screen).
// Days are local `YYYY-MM-DD`; weekdays 0 = Sunday, as on the repetitions.

/** The fixed parts of the day, the same for every congregation (decided 2026-12-06). */
export const WEEK_PARTS = ['morning', 'noon', 'afternoon', 'evening'] as const
export type WeekPart = (typeof WEEK_PARTS)[number]

/** The part of the day a meeting falls in, from its start (« HH:MM »): before 12:00, 12:00 to 13:59, 14:00 to 16:59, from 17:00. */
export function partOfDay(time: string): WeekPart {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  const at = hours * 60 + minutes
  if (at < 12 * 60) return 'morning'
  if (at < 14 * 60) return 'noon'
  if (at < 17 * 60) return 'afternoon'
  return 'evening'
}

/** The horizon is a number of weeks from today, four or eight (default eight). */
export type WeekHorizon = 4 | 8

/** A displayed field of the event type, with the lines of the answer; a field with no answer is left out. */
export interface WeekField {
  id: number
  lines: string[]
}

/** Who a repetition is for: everyone, one or more groups (the « Par groupe » meetings), or chosen people or roles (never shown). */
export type WeekAudience =
  | { kind: 'everyone' }
  | { kind: 'groups'; groups: { id: number; name: string }[] }
  | { kind: 'other' }

/** A repetition as the document reads it. `startTime` null: no time, its row takes its name. */
export interface WeekRule {
  id: number
  weekDay: number
  startTime: string | null
  /** Its own name, null when it takes the type's. */
  name: string | null
  validFrom: string
  validUntil: string | null
  /** The day up to which its occurrences exist or were deliberately left out (the job's high-water mark). */
  generatedUntil: string | null
  fields: WeekField[]
  /** Its conductors, one per duty slot of the chosen schedule, in order; null when open or the person has left. */
  conductors: (BoardPerson | null)[]
  audience: WeekAudience
}

/** An event linked to a repetition: the day it stands for. Every linked event counts, whoever may see it. */
export interface WeekOccurrence {
  ruleId: number
  occurrenceDay: string
}

/** A linked event the viewer may see and whose schedules are published: a change to show if it differs from its rule. */
export interface WeekEventFact {
  ruleId: number
  occurrenceDay: string
  /** The local day it sits on now. */
  day: string
  startTime: string | null
  fields: WeekField[]
}

export interface WeekViewer {
  /** The screen marks the reader's group and open conductor slots; the paper never does. */
  screen: boolean
  groupId: number | null
  /** Who may act on the document: its open slots read « À pourvoir » on screen only. */
  canAct: boolean
}

export interface WeekInput {
  kindName: string
  /** Today, local. */
  today: string
  horizon: WeekHorizon
  rules: WeekRule[]
  occurrences: WeekOccurrence[]
  facts: WeekEventFact[]
  viewer: WeekViewer
}

/** A change to come: a repetition starting within the horizon, under the current cell it replaces. */
export interface WeekAheadLine {
  startsOn: string
  time: string | null
  lines: string[]
  /** The group whose meeting it is, for a group's repetition. */
  group: string | null
}

export interface WeekGroupDetail {
  id: number
  name: string
  /** The reader's own group, on screen only. */
  mine: boolean
  time: string | null
  lines: string[]
  conductors: (BoardPerson | null)[]
  changes: WeekAheadLine[]
  endsOn: string | null
  startsOn: string | null
}

/** One repetition in its cell. `title` is set on an untimed row: the repetition's name. */
export interface WeekRuleEntry {
  kind: 'rule'
  title: string | null
  time: string | null
  lines: string[]
  conductors: (BoardPerson | null)[]
  changes: WeekAheadLine[]
  endsOn: string | null
  startsOn: string | null
}

/** The « Par groupe » cell: one repetition per group in the same slot. `common` is the time and place they all share. */
export interface WeekGroupEntry {
  kind: 'groups'
  title: string | null
  groups: WeekGroupDetail[]
  common: { time: string | null; lines: string[] } | null
}

export type WeekCellEntry = WeekRuleEntry | WeekGroupEntry

export interface WeekDay {
  weekDay: number
  /** Untimed repetitions, each a row by its name. */
  untimed: WeekCellEntry[]
  /** The timed repetitions by part of the day. */
  parts: Partial<Record<WeekPart, WeekCellEntry[]>>
  /** No repetition in force today: « Pas de réunion ». */
  empty: boolean
}

/** A one-time change within the horizon, listed under the grid. */
export type WeekChange =
  | { kind: 'none'; day: string; group: string | null }
  | {
      kind: 'moved'
      day: string
      toDay: string
      time: string | null
      lines: string[]
      group: string | null
    }
  | {
      kind: 'changed'
      day: string
      time: string | null
      lines: string[]
      from: { time: string | null; lines: string[] }
      group: string | null
    }

export interface WeekPlan {
  /** The parts shown, in order; a part no repetition uses all week is left out (midi usually). */
  parts: WeekPart[]
  /** Monday to Sunday, every day listed. */
  days: WeekDay[]
  changes: WeekChange[]
  horizonEnd: string
}

const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0]

const sameLines = (a: string[], b: string[]) => a.length === b.length && a.every((line, i) => line === b[i])

/** The lines of a field set, in their order. */
const linesOf = (fields: WeekField[]) => fields.flatMap(field => field.lines)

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
  rule.audience.kind === 'groups' ? rule.audience.groups.map(g => g.name).join(', ') : null

/** The one-time changes within the horizon: an occurrence with no event left, one moved or changed on its own. */
function changesOf(input: WeekInput, horizonEnd: string, shown: WeekRule[]): WeekChange[] {
  const { today, occurrences, facts } = input
  const linked = new Set(occurrences.map(o => `${o.ruleId}|${o.occurrenceDay}`))
  const changes: WeekChange[] = []
  for (const rule of shown) {
    if (rule.generatedUntil == null) continue
    const from = rule.validFrom > today ? rule.validFrom : today
    const to =
      [horizonEnd, rule.generatedUntil, rule.validUntil].filter((d): d is string => d != null).sort()[0] ?? horizonEnd
    for (const day of daysOnWeekday(rule.weekDay, from, to)) {
      if (!linked.has(`${rule.id}|${day}`)) changes.push({ kind: 'none', day, group: groupNames(rule) })
    }
  }
  const byId = new Map(shown.map(rule => [rule.id, rule]))
  for (const fact of facts) {
    const rule = byId.get(fact.ruleId)
    if (rule == null || fact.occurrenceDay < today || fact.occurrenceDay > horizonEnd) continue
    const moved = fact.day !== fact.occurrenceDay
    const timeChanged = (fact.startTime ?? null) !== (rule.startTime ?? null)
    const fieldsChanged = !sameLines(linesOf(fact.fields), linesOf(rule.fields))
    if (!moved && !timeChanged && !fieldsChanged) continue
    const group = groupNames(rule)
    changes.push(
      moved
        ? {
            kind: 'moved',
            day: fact.occurrenceDay,
            toDay: fact.day,
            time: fact.startTime,
            lines: linesOf(fact.fields),
            group,
          }
        : {
            kind: 'changed',
            day: fact.occurrenceDay,
            time: fact.startTime,
            lines: linesOf(fact.fields),
            from: { time: rule.startTime, lines: linesOf(rule.fields) },
            group,
          },
    )
  }
  return changes.sort((a, b) => a.day.localeCompare(b.day) || a.kind.localeCompare(b.kind))
}

/** The repetition's line for a change to come, or for its group. */
function aheadLine(rule: WeekRule): WeekAheadLine {
  return {
    startsOn: rule.validFrom,
    time: rule.startTime,
    lines: linesOf(rule.fields),
    group: groupNames(rule),
  }
}

/** The plan of the Agenda hebdomadaire for one reader, as of `today`. */
export function planWeekAgenda(input: WeekInput): WeekPlan {
  const { today, viewer, kindName } = input
  const horizonEnd = addDays(today, input.horizon * 7)
  const shown = input.rules.filter(rule => rule.audience.kind !== 'other')
  const isCurrent = (rule: WeekRule) => rule.validFrom <= today && (rule.validUntil == null || rule.validUntil >= today)
  const current = shown.filter(isCurrent)
  const upcoming = shown.filter(rule => rule.validFrom > today && rule.validFrom <= horizonEnd)
  // The rule a rule takes over from: the one ending the day before it starts (a change from a date).
  const predecessorOf = (rule: WeekRule) => shown.find(each => each.validUntil === addDays(rule.validFrom, -1)) ?? null
  // The current rule an upcoming one replaces, through any chain of changes to come; none for a new meeting.
  const rootOf = (rule: WeekRule): WeekRule | null => {
    let previous = predecessorOf(rule)
    for (let steps = 0; previous != null && steps < shown.length; steps++) {
      if (isCurrent(previous)) return previous
      previous = predecessorOf(previous)
    }
    return null
  }
  const aheadOf = new Map<number, WeekRule[]>()
  const standalone: WeekRule[] = []
  for (const rule of upcoming) {
    const root = rootOf(rule)
    if (root == null) standalone.push(rule)
    else aheadOf.set(root.id, [...(aheadOf.get(root.id) ?? []), rule])
  }
  const successorOf = (rule: WeekRule) =>
    rule.validUntil == null
      ? null
      : (shown.find(each => each.validFrom === addDays(rule.validUntil as string, 1)) ?? null)

  const dayEntries = new Map<number, { untimed: Map<string, WeekCellEntry>; parts: Map<WeekPart, WeekCellEntry[]> }>()
  for (const weekDay of MONDAY_FIRST) dayEntries.set(weekDay, { untimed: new Map(), parts: new Map() })

  const groupsIn = new Map<
    string,
    { rules: WeekRule[]; weekDay: number; title: string | null; part: WeekPart | null }
  >()
  const build = (rule: WeekRule, aheadRules: WeekRule[]) => {
    const ahead = [...aheadRules].sort((a, b) => a.validFrom.localeCompare(b.validFrom)).map(aheadLine)
    const ends = rule.validUntil != null && rule.validUntil <= horizonEnd && successorOf(rule) == null
    return {
      time: rule.startTime,
      lines: linesOf(rule.fields),
      conductors: rule.conductors,
      changes: ahead,
      endsOn: ends ? (rule.validUntil as string) : null,
    }
  }

  const placeUntimed = (weekDay: number, key: string, entry: WeekCellEntry) =>
    dayEntries.get(weekDay)?.untimed.set(key, entry)
  const placeAt = (weekDay: number, part: WeekPart, entry: WeekCellEntry) => {
    const day = dayEntries.get(weekDay)
    if (day == null) return
    day.parts.set(part, [...(day.parts.get(part) ?? []), entry])
  }

  for (const rule of [...current, ...standalone]) {
    const timed = rule.startTime != null
    const title = timed ? null : (rule.name ?? kindName)
    if (rule.audience.kind === 'groups') {
      const part = timed ? partOfDay(rule.startTime as string) : null
      const key = `${rule.weekDay}|${part ?? `untimed:${title}`}`
      const bucket = groupsIn.get(key) ?? { rules: [], weekDay: rule.weekDay, title, part }
      bucket.rules.push(rule)
      groupsIn.set(key, bucket)
      continue
    }
    const detail = build(rule, rule.validFrom <= today ? (aheadOf.get(rule.id) ?? []) : [])
    const entry: WeekCellEntry = {
      kind: 'rule',
      title,
      ...detail,
      startsOn: rule.validFrom > today ? rule.validFrom : null,
    }
    if (timed) placeAt(rule.weekDay, partOfDay(rule.startTime as string), entry)
    else placeUntimed(rule.weekDay, `rule|${rule.id}`, entry)
  }

  for (const bucket of groupsIn.values()) {
    const groups: WeekGroupDetail[] = []
    for (const rule of bucket.rules) {
      if (rule.audience.kind !== 'groups') continue
      const detail = build(rule, rule.validFrom <= today ? (aheadOf.get(rule.id) ?? []) : [])
      for (const group of rule.audience.groups) {
        groups.push({
          id: group.id,
          name: group.name,
          mine: viewer.screen && viewer.groupId === group.id,
          time: detail.time,
          lines: detail.lines,
          conductors: detail.conductors,
          changes: detail.changes,
          endsOn: detail.endsOn,
          startsOn: rule.validFrom > today ? rule.validFrom : null,
        })
      }
    }
    groups.sort((a, b) => a.name.localeCompare(b.name))
    const same = groups.every(group => group.time === groups[0]?.time && sameLines(group.lines, groups[0]?.lines ?? []))
    const entry: WeekGroupEntry = {
      kind: 'groups',
      title: bucket.title,
      groups,
      common: same && groups[0] != null ? { time: groups[0].time, lines: groups[0].lines } : null,
    }
    if (bucket.part == null) placeUntimed(bucket.weekDay, `group|${bucket.title}`, entry)
    else placeAt(bucket.weekDay, bucket.part, entry)
  }

  const days: WeekDay[] = MONDAY_FIRST.map(weekDay => {
    const day = dayEntries.get(weekDay)
    const untimed = [...(day?.untimed.values() ?? [])]
    const parts = Object.fromEntries(day?.parts ?? []) as WeekDay['parts']
    return { weekDay, untimed, parts, empty: untimed.length === 0 && Object.keys(parts).length === 0 }
  })
  const visible = WEEK_PARTS.filter(part => days.some(day => (day.parts[part]?.length ?? 0) > 0))
  return { parts: visible, days, changes: changesOf(input, horizonEnd, shown), horizonEnd }
}
