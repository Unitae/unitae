import {
  holderLines,
  namesakesOf,
  type WeekHolder,
  type WeekHolderLine,
} from '~/features/display-board/model/week-agenda-names'
import { addDays, daysBetween } from '~/shared/utils/calendar-day'
import { formatGroupName } from '~/shared/utils/format-group-name'

// The « Agenda hebdomadaire »: the repetitions in force today, as a grid of weekday × part of the day, and the changes
// to come within the horizon. The screen and the printed sheet draw the plan this file makes, so they cannot differ
// (only the reader's own marks differ, and only on screen). Days are local `YYYY-MM-DD`; weekdays 0 = Sunday.

/** The fixed parts of the day, the same for every congregation: always four columns on paper. */
export const WEEK_PARTS = ['morning', 'noon', 'afternoon', 'evening'] as const
export type WeekPart = (typeof WEEK_PARTS)[number]

/** How a meeting takes place: on site, both, or by videoconference alone. */
export const WEEK_FORMATS = ['on-site', 'hybrid', 'remote'] as const
export type WeekFormat = (typeof WEEK_FORMATS)[number]

/** The part of the day a meeting falls in, from its start (« HH:MM »): before 11:30, 11:30 to 13:59, 14:00 to 16:59, from 17:00. */
export function partOfDay(time: string): WeekPart {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  const at = hours * 60 + minutes
  if (at < 11 * 60 + 30) return 'morning'
  if (at < 14 * 60) return 'noon'
  if (at < 17 * 60) return 'afternoon'
  return 'evening'
}

/** The horizon is a number of weeks from today, four or eight (default eight). */
export type WeekHorizon = 4 | 8

/** A displayed answer of the event type, with the lines it prints; an answer with no line is left out. Unlabelled. */
export interface WeekField {
  id: number
  lines: string[]
}

/** A duty of the chosen schedule, with its label (the data's name, never the app's) and who holds it. */
export interface WeekTask {
  label: string
  /** Null for an open task. */
  holder: WeekHolder | null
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
  format: WeekFormat | null
  fields: WeekField[]
  /** The duties of the chosen schedule, in order. */
  tasks: WeekTask[]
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
  format: WeekFormat | null
  fields: WeekField[]
}

export interface WeekViewer {
  /** The screen marks the reader's group; the paper never does. */
  screen: boolean
  groupId: number | null
  /** Who may act on the document: its open tasks read « À pourvoir » on screen only. */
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

/** A cell's detail: its time, the answers it prints, its format and who holds its tasks. */
export interface WeekDetail {
  time: string | null
  lines: string[]
  format: WeekFormat | null
  holders: WeekHolderLine[]
}

export interface WeekRuleEntry extends WeekDetail {
  kind: 'rule'
  /** Set on an untimed row: the repetition's name. */
  title: string | null
}

export interface WeekGroupDetail extends WeekDetail {
  id: number
  name: string
  /** The reader's own group, on screen only. */
  mine: boolean
}

/** The « Par groupe » cell: one repetition per group in the same slot. `common` is the detail they all share. */
export interface WeekGroupEntry {
  kind: 'groups'
  title: string | null
  groups: WeekGroupDetail[]
  common: Pick<WeekDetail, 'time' | 'lines' | 'format'> | null
}

export type WeekCellEntry = WeekRuleEntry | WeekGroupEntry

export interface WeekDay {
  weekDay: number
  /** Untimed repetitions, across the four parts. */
  untimed: WeekCellEntry[]
  /** The timed repetitions by part of the day. */
  parts: Partial<Record<WeekPart, WeekCellEntry[]>>
  /** No repetition in force today: a blank day. */
  empty: boolean
}

/** A change to come, listed under the grid (« À venir »). */
export type WeekChange =
  | { kind: 'none'; day: string; group: string | null }
  | {
      kind: 'moved'
      day: string
      toDay: string
      time: string | null
      lines: string[]
      format: WeekFormat | null
      group: string | null
    }
  | {
      kind: 'changed'
      day: string
      time: string | null
      lines: string[]
      format: WeekFormat | null
      from: { time: string | null; lines: string[]; format: WeekFormat | null }
      group: string | null
    }
  | {
      kind: 'starts'
      startsOn: string
      weekDay: number
      time: string | null
      lines: string[]
      format: WeekFormat | null
      group: string | null
    }
  | { kind: 'ends'; endsOn: string; weekDay: number; group: string | null }

export interface WeekPlan {
  /** The four parts, always, in order: the paper keeps four columns. */
  parts: WeekPart[]
  /** Monday to Sunday, every day listed. */
  days: WeekDay[]
  changes: WeekChange[]
  horizonEnd: string
  /** Saturday and Sunday print the same thing: one merged row « Samedi et dimanche ». */
  weekendShared: boolean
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
  rule.audience.kind === 'groups' ? rule.audience.groups.map(g => formatGroupName(g.name)).join(', ') : null

const isInForce = (rule: WeekRule, day: string) =>
  rule.validFrom <= day && (rule.validUntil == null || rule.validUntil >= day)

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
function changesOf(input: WeekInput, horizonEnd: string, shown: WeekRule[]): WeekChange[] {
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

/** A printed entry, without the reader's marks nor the ids: what the paper would print of it. */
function printable(entry: WeekCellEntry): unknown {
  if (entry.kind === 'rule') {
    return { title: entry.title, time: entry.time, lines: entry.lines, format: entry.format, holders: entry.holders }
  }
  return {
    title: entry.title,
    common: entry.common,
    groups: entry.groups.map(g => ({ name: g.name, time: g.time, lines: g.lines, format: g.format })),
  }
}

/** The printed content of a day, for comparing two days. */
function printedDay(day: WeekDay): string {
  return JSON.stringify({
    untimed: day.untimed.map(printable),
    partCells: WEEK_PARTS.map(part => (day.parts[part] ?? []).map(printable)),
  })
}

/** The « Par groupe » entry of one slot: every group's repetition, with the detail they share when they all share it. */
function groupEntry(
  bucket: { rules: WeekRule[]; title: string | null },
  detailOf: (rule: WeekRule) => WeekDetail,
  viewer: WeekViewer,
): WeekGroupEntry {
  const groups: WeekGroupDetail[] = []
  for (const rule of bucket.rules) {
    if (rule.audience.kind !== 'groups') continue
    const detail = detailOf(rule)
    for (const group of rule.audience.groups) {
      groups.push({
        ...detail,
        id: group.id,
        name: formatGroupName(group.name),
        mine: viewer.screen && viewer.groupId === group.id,
      })
    }
  }
  groups.sort((a, b) => a.name.localeCompare(b.name))
  const first = groups[0]
  const same = groups.every(
    group => group.time === first?.time && group.format === first?.format && sameLines(group.lines, first?.lines ?? []),
  )
  return {
    kind: 'groups',
    title: bucket.title,
    groups,
    common: same && first != null ? { time: first.time, lines: first.lines, format: first.format } : null,
  }
}

/** Whether two days print the same thing, the paper's content only. */
function weekendIsShared(days: WeekDay[]): boolean {
  const saturday = days.find(day => day.weekDay === 6)
  const sunday = days.find(day => day.weekDay === 0)
  return saturday != null && sunday != null && printedDay(saturday) === printedDay(sunday)
}

/** The rules of a day's slot, each group rule grouped with the others in its slot. */
function slotsOf(rules: WeekRule[], kindName: string) {
  const buckets = new Map<string, { rules: WeekRule[]; weekDay: number; title: string | null; part: WeekPart | null }>()
  for (const rule of rules) {
    if (rule.audience.kind !== 'groups') continue
    const timed = rule.startTime != null
    const title = timed ? null : (rule.name ?? kindName)
    const part = timed ? partOfDay(rule.startTime as string) : null
    const key = `${rule.weekDay}|${part ?? `untimed:${title}`}`
    const bucket = buckets.get(key) ?? { rules: [], weekDay: rule.weekDay, title, part }
    bucket.rules.push(rule)
    buckets.set(key, bucket)
  }
  return buckets
}

/** The plan of the Agenda hebdomadaire for one reader, as of `today`. */
export function planWeekAgenda(input: WeekInput): WeekPlan {
  const { today, viewer, kindName } = input
  const horizonEnd = addDays(today, input.horizon * 7)
  const shown = input.rules.filter(rule => rule.audience.kind !== 'other')
  const current = shown.filter(rule => isInForce(rule, today))
  const namesakes = namesakesOf(shown.flatMap(rule => rule.tasks.map(task => task.holder)))
  const detailOf = (rule: WeekRule): WeekDetail => ({
    time: rule.startTime,
    lines: linesOf(rule.fields),
    format: rule.format,
    holders: holderLines(rule.tasks, namesakes),
  })

  const dayEntries = new Map<number, { untimed: Map<string, WeekCellEntry>; parts: Map<WeekPart, WeekCellEntry[]> }>()
  for (const weekDay of MONDAY_FIRST) dayEntries.set(weekDay, { untimed: new Map(), parts: new Map() })
  const placeUntimed = (weekDay: number, key: string, entry: WeekCellEntry) =>
    dayEntries.get(weekDay)?.untimed.set(key, entry)
  const placeAt = (weekDay: number, part: WeekPart, entry: WeekCellEntry) => {
    const day = dayEntries.get(weekDay)
    if (day == null) return
    day.parts.set(part, [...(day.parts.get(part) ?? []), entry])
  }

  for (const rule of current.filter(each => each.audience.kind !== 'groups')) {
    const entry: WeekRuleEntry = {
      kind: 'rule',
      title: rule.startTime == null ? (rule.name ?? kindName) : null,
      ...detailOf(rule),
    }
    if (rule.startTime != null) placeAt(rule.weekDay, partOfDay(rule.startTime), entry)
    else placeUntimed(rule.weekDay, `rule|${rule.id}`, entry)
  }
  for (const bucket of slotsOf(current, kindName).values()) {
    const entry = groupEntry(bucket, detailOf, viewer)
    if (bucket.part == null) placeUntimed(bucket.weekDay, `group|${bucket.title}`, entry)
    else placeAt(bucket.weekDay, bucket.part, entry)
  }

  const days: WeekDay[] = MONDAY_FIRST.map(weekDay => {
    const day = dayEntries.get(weekDay)
    const untimed = [...(day?.untimed.values() ?? [])]
    const parts = Object.fromEntries(day?.parts ?? []) as WeekDay['parts']
    return { weekDay, untimed, parts, empty: untimed.length === 0 && Object.keys(parts).length === 0 }
  })
  return {
    parts: [...WEEK_PARTS],
    days,
    changes: changesOf(input, horizonEnd, shown),
    horizonEnd,
    weekendShared: weekendIsShared(days),
  }
}
