import { type BoardPerson, formatBoardPersonName } from '~/features/display-board/model/board-roster'
import type {
  WeekAheadLine,
  WeekCellEntry,
  WeekChange,
  WeekGroupEntry,
  WeekPart,
  WeekRuleEntry,
} from '~/features/display-board/model/week-agenda'
import type { WeekDateLabels } from '~/features/display-board/model/week-agenda-dates'
import * as m from '~/i18n/paraglide/messages'
import { formatGroupName } from '~/shared/utils/format-group-name'

// What the « Agenda hebdomadaire » writes, once for the screen and the printed sheet: a cell's time and places, its
// conductors, its changes to come, and the one-time changes under the grid. The screen adds its marks on top.

/** The screen's and the paper's reading of the same plan. */
export interface WeekReading {
  /** The reader's own marks, on screen only. */
  screen: boolean
  /** Whether the reader may fill the open slots: « À pourvoir » on screen, for them only. */
  canAct: boolean
}

export function partLabel(part: WeekPart): string {
  switch (part) {
    case 'morning':
      return m.board_week_part_morning()
    case 'noon':
      return m.board_week_part_noon()
    case 'afternoon':
      return m.board_week_part_afternoon()
    case 'evening':
      return m.board_week_part_evening()
  }
}

/** « 09:30, Salle du Royaume, Sur place »: the time, then the displayed answers. */
export function detailLine(time: string | null, lines: string[]): string {
  return [time, ...lines].filter(part => part != null && part !== '').join(', ')
}

/** Who holds the conductor slots: names, and « À pourvoir » for an open one only where the reader may act. */
export function conductorsOf(conductors: (BoardPerson | null)[], { screen, canAct }: WeekReading): string[] {
  const names = conductors.flatMap(person => (person == null ? [] : [formatBoardPersonName(person).plain]))
  const open = conductors.some(person => person == null) && screen && canAct
  return open ? [...names, m.board_week_open()] : names
}

export function aheadText(line: WeekAheadLine, dates: WeekDateLabels): string {
  const text = `${m.board_week_starts_on({ date: dates.startsOn(line.startsOn) })} : ${detailLine(line.time, line.lines)}`
  return line.group == null ? text : `${text} · ${formatGroupName(line.group)}`
}

export function changeText(change: WeekChange, dates: WeekDateLabels): string {
  const day = dates.short(change.day)
  const group = change.group
  if (change.kind === 'none') {
    return group == null
      ? m.board_week_change_none({ day })
      : m.board_week_change_none_group({ day, group: formatGroupName(group) })
  }
  const detail = detailLine(change.time, change.lines)
  const text =
    change.kind === 'moved'
      ? m.board_week_change_moved({ day, toDay: dates.long(change.toDay), detail })
      : m.board_week_change_changed({ day, detail, before: detailLine(change.from.time, change.from.lines) })
  return group == null ? text : m.board_week_change_for_group({ text, group: formatGroupName(group) })
}

/** The « +1 autre » count on screen, past two changes to come. */
export function moreLabel(count: number): string {
  return count === 1 ? m.board_week_more_one() : m.board_week_more_many({ count })
}

/** A repetition's reading: its title, its time and places, its conductors, its changes to come, where it ends. */
export function ruleReading(entry: WeekRuleEntry, dates: WeekDateLabels, reading: WeekReading) {
  return {
    title: entry.title,
    startsOn: entry.startsOn == null ? null : m.board_week_starts_on({ date: dates.startsOn(entry.startsOn) }),
    time: entry.time,
    lines: entry.lines,
    conductors: conductorsOf(entry.conductors, reading),
    changes: entry.changes.map(line => aheadText(line, dates)),
    endsOn: entry.endsOn == null ? null : m.board_week_ends_on({ date: dates.startsOn(entry.endsOn) }),
  }
}

/** A group cell's reading: the reader's own group (screen), the others by name, and the common time and place. */
export function groupReading(entry: WeekGroupEntry, dates: WeekDateLabels, reading: WeekReading) {
  const mine = reading.screen ? (entry.groups.find(group => group.mine) ?? null) : null
  const others = entry.groups.filter(group => group !== mine).map(group => formatGroupName(group.name))
  return {
    mine:
      mine == null
        ? null
        : {
            name: formatGroupName(mine.name),
            time: mine.time,
            lines: mine.lines,
            conductors: conductorsOf(mine.conductors, reading),
            changes: mine.changes.map(line => aheadText(line, dates)),
            endsOn: mine.endsOn == null ? null : m.board_week_ends_on({ date: dates.startsOn(mine.endsOn) }),
          },
    others,
    common: mine == null ? entry.common : null,
  }
}

export function isGroupEntry(entry: WeekCellEntry): entry is WeekGroupEntry {
  return entry.kind === 'groups'
}
