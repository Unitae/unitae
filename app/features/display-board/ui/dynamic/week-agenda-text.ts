import type { WeekChange, WeekDetail, WeekFormat, WeekPart } from '~/features/display-board/model/week-agenda'
import type { WeekDateLabels } from '~/features/display-board/model/week-agenda-dates'
import { weekdayHeading } from '~/features/display-board/model/week-agenda-dates'
import type { WeekHolderLine } from '~/features/display-board/model/week-agenda-names'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { stripDiacritics } from '~/shared/utils/strip-diacritics'

// What the « Agenda hebdomadaire » writes, once for the screen and the printed sheet: a cell's time and answers, its
// format, who holds its tasks, and the changes to come under the grid. The screen adds its marks on top.

/** The screen's and the paper's reading of the same plan. */
export interface WeekReading {
  /** The reader's own marks, on screen only. */
  screen: boolean
  /** Whether the reader may fill the open tasks: « À pourvoir » on screen, for them only. */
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

/** A format's word, as the legend and the cell write it: « Sur place », « Hybride », « Visioconférence ». */
export function formatWord(format: WeekFormat): string {
  switch (format) {
    case 'on-site':
      return m.event_format_on_site()
    case 'hybrid':
      return m.event_format_hybrid()
    case 'remote':
      return m.event_format_remote()
  }
}

/** The legend's lines, always the three formats in the same order, each with its meaning. */
export function legendLines(): { format: WeekFormat; text: string }[] {
  return [
    { format: 'on-site', text: m.board_week_legend_on_site({ label: formatWord('on-site') }) },
    { format: 'hybrid', text: m.board_week_legend_hybrid({ label: formatWord('hybrid') }) },
    { format: 'remote', text: m.board_week_legend_remote({ label: formatWord('remote') }) },
  ]
}

/**
 * The answers a cell prints, without a value that only repeats its format's word (« Visioconférence » on a videoconference):
 * the word is printed once, by the format. Case and accents do not count.
 */
export function displayedLines(lines: string[], format: WeekFormat | null): string[] {
  if (format == null) return lines
  const word = foldText(formatWord(format))
  return lines.filter(line => foldText(line) !== word)
}

function foldText(text: string): string {
  return stripDiacritics(text).replace(/\s+/g, ' ').trim()
}

/** The lines a detail prints in a list: its time, its answers, then its format's word in lower case. */
export function detailLine(time: string | null, lines: string[], format: WeekFormat | null): string {
  const word = format == null ? null : formatWord(format).toLocaleLowerCase(getLocale())
  return [time, ...displayedLines(lines, format), word].filter(part => part != null && part !== '').join(', ')
}

/** A task's holder on a line: its name, « À pourvoir » for an open task the reader may fill (screen only), else a dash. */
export function holderText(line: WeekHolderLine, { screen, canAct }: WeekReading): string {
  if (line.name != null) return line.name
  return screen && canAct ? m.board_week_open() : '—'
}

/** One line of a cell's holders: the label (several tasks) and the holder. */
export function holderLineText(line: WeekHolderLine, reading: WeekReading): string {
  const who = holderText(line, reading)
  return line.label == null ? who : `${line.label} : ${who}`
}

/** The start of a change to come: « Mercredi, à partir du 6 janv. 2027 : 09:30, Salle des Tilleuls, hybride. ». */
function startsText(change: Extract<WeekChange, { kind: 'starts' }>, dates: WeekDateLabels): string {
  const detail = detailLine(change.time, change.lines, change.format)
  return m.board_week_change_starts({
    weekday: weekdayHeading(change.weekDay, getLocale()),
    date: dates.startsOn(change.startsOn),
    detail,
  })
}

export function changeText(change: WeekChange, dates: WeekDateLabels): string {
  if (change.kind === 'starts') return withGroup(startsText(change, dates), change.group)
  if (change.kind === 'ends') {
    const ends = m.board_week_ends_on({ date: dates.startsOn(change.endsOn) })
    return withGroup(
      m.board_week_change_ends({ weekday: weekdayHeading(change.weekDay, getLocale()), ends }),
      change.group,
    )
  }
  const day = dates.short(change.day)
  if (change.kind === 'none') {
    return change.group == null
      ? m.board_week_change_none({ day })
      : m.board_week_change_none_group({ day, group: change.group })
  }
  const detail = detailLine(change.time, change.lines, change.format)
  const text =
    change.kind === 'moved'
      ? m.board_week_change_moved({ day, toDay: dates.long(change.toDay), detail })
      : m.board_week_change_changed({
          day,
          detail,
          before: detailLine(change.from.time, change.from.lines, change.from.format),
        })
  return withGroup(text, change.group)
}

function withGroup(text: string, group: string | null): string {
  return group == null ? text : m.board_week_change_for_group({ text, group })
}

/** The « + 1 autre » count on screen, past two changes to come. */
export function moreLabel(count: number): string {
  return count === 1 ? m.board_week_more_one() : m.board_week_more_many({ count })
}

/** The « Samedi et dimanche » row label, from the locale's own weekday names. */
export function weekendLabel(): string {
  const saturday = weekdayHeading(6, getLocale())
  const sunday = weekdayHeading(0, getLocale()).toLocaleLowerCase(getLocale())
  return m.board_week_weekend({ first: saturday, second: sunday })
}

/** The detail a cell's time and answers print, for a group cell's common line. */
export function commonDetail(common: Pick<WeekDetail, 'time' | 'lines' | 'format'>): string {
  return detailLine(common.time, common.lines, common.format)
}
