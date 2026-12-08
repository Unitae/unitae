import {
  isLayoutOptionValue,
  LAYOUT_OPTION_DEFAULTS,
  type LayoutOptionValue,
} from '~/features/display-board/model/board-appearance'
import type { EventsListRow } from '~/features/display-board/model/events-list-sheet'

// How the events list is arranged, from its plan: « Grandes rubriques » (a heading per event, its date beneath) or
// « Liste compacte » (month headings, one line per event). The choice is the admin's layout option; « Automatique »
// picks from how many events the list prints, so the screen and the sheet always agree.

export type EventsListShapeChoice = LayoutOptionValue<'shape'>
export type EventsListShape = Exclude<EventsListShapeChoice, 'auto'>

/** « Automatique » keeps the headings up to this many printed events, and the compact list beyond. */
export const AUTO_HEADINGS_MAX_EVENTS = 10

/** The shape the list takes: the admin's choice, or for « Automatique » the one the printed count suits. */
export function resolveEventsListShape(choice: EventsListShapeChoice, printedCount: number): EventsListShape {
  if (choice !== 'auto') return choice
  return printedCount <= AUTO_HEADINGS_MAX_EVENTS ? 'headings' : 'compact'
}

/** How many events paper prints: those for everyone. */
export function printedCountOf(rows: EventsListRow[]): number {
  return rows.filter(row => !row.restricted).length
}

/** A group of rows under one heading: the same name and type (headings), or the same month (compact). */
export interface EventsListGroup {
  key: string
  heading: string
  rows: EventsListRow[]
  /**
   * The values every row of the group shares, printed once under its dates rather than after each; null when they
   * differ, or when there are none to share.
   */
  sharedValues: string[] | null
}

/** The values a group shares, when all its rows show the same ones and there are some. */
export function sharedValuesOf(rows: EventsListRow[]): string[] | null {
  const [first] = rows
  if (first == null || first.values.length === 0) return null
  const same = rows.every(
    row => row.values.length === first.values.length && row.values.every((v, i) => v === first.values[i]),
  )
  return same ? first.values : null
}

/**
 * The groups of rows in the order the list reads them. Headings gather the events of one name and type, each group
 * where its first event falls; the compact list gathers by month. Rows keep their date order within a group.
 */
export function groupRowsOf(rows: EventsListRow[], shape: EventsListShape): EventsListGroup[] {
  const groups = new Map<string, EventsListRow[]>()
  const headingOf = new Map<string, string>()
  for (const row of rows) {
    const key = shape === 'headings' ? `${row.kindId}\u0000${row.heading}` : row.month
    const heading = shape === 'headings' ? row.heading : row.monthLabel
    const members = groups.get(key)
    if (members) members.push(row)
    else {
      groups.set(key, [row])
      headingOf.set(key, heading)
    }
  }
  return [...groups].map(([key, members]) => ({
    key,
    heading: headingOf.get(key) ?? '',
    rows: members,
    sharedValues: shape === 'headings' ? sharedValuesOf(members) : null,
  }))
}

/**
 * A compact line's text: its short date, its hour, then its values, joined by « · ». Each line names its heading too
 * when the list holds more than one, so a line never reads as belonging to another event.
 */
export function compactLineOf(row: EventsListRow, withHeading: boolean): string {
  const parts = [withHeading ? row.heading : null, row.shortDate, row.time, ...row.values]
  return parts.filter((part): part is string => part != null && part !== '').join(' · ')
}

/** Whether a compact list needs each line to name its heading: more than one heading among its printed rows. */
export function compactNamesHeadings(rows: EventsListRow[]): boolean {
  return new Set(rows.filter(row => !row.restricted).map(row => `${row.kindId}\u0000${row.heading}`)).size > 1
}

/** The two layout options of the list, read from a document's stored options; a missing or unknown one reads as its default. */
export function eventsListChoicesOf(options: Partial<Record<string, unknown>>): {
  shape: EventsListShapeChoice
  dateBlock: 'below' | 'left'
} {
  return {
    shape: isLayoutOptionValue('shape', options.shape) ? options.shape : LAYOUT_OPTION_DEFAULTS.shape,
    dateBlock: isLayoutOptionValue('dateBlock', options.dateBlock)
      ? options.dateBlock
      : LAYOUT_OPTION_DEFAULTS.dateBlock,
  }
}
