import type {
  WeekCellEntry,
  WeekDay,
  WeekDetail,
  WeekGroupDetail,
  WeekGroupEntry,
  WeekInput,
  WeekPart,
  WeekPlan,
  WeekRule,
  WeekRuleEntry,
  WeekViewer,
} from '~/features/display-board/model/week-agenda.type'
import { WEEK_PARTS } from '~/features/display-board/model/week-agenda.type'
import { changesOf, linesOf, sameLines } from '~/features/display-board/model/week-agenda-changes'
import { holderLines, namesakesOf } from '~/features/display-board/model/week-agenda-names'
import { addDays } from '~/shared/utils/calendar-day'
import { formatGroupName } from '~/shared/utils/format-group-name'

export * from '~/features/display-board/model/week-agenda.type'

// The « Agenda hebdomadaire »: the plan of the repetitions in force today, as a grid of weekday × part of the day.

/** The part of the day a meeting falls in, from its start (« HH:MM »): before 11:30, 11:30 to 13:59, 14:00 to 16:59, from 17:00. */
export function partOfDay(time: string): WeekPart {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  const at = hours * 60 + minutes
  if (at < 11 * 60 + 30) return 'morning'
  if (at < 14 * 60) return 'noon'
  if (at < 17 * 60) return 'afternoon'
  return 'evening'
}

const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0]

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

const isInForce = (rule: WeekRule, day: string) =>
  rule.validFrom <= day && (rule.validUntil == null || rule.validUntil >= day)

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
