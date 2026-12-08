import { describe, expect, it } from 'vitest'
import { type EventsListSheetPlan, fitEventsListSheet, type SheetEntry } from './events-list-pages'
import type { EventsListShape } from './events-list-shape'
import type { EventsListRow, EventsListTextBlock } from './events-list-sheet'
import type { TextMeasurer } from './sheet-text'

// A fixed-width stand-in for the font: every character is half an em wide.
const measurer: TextMeasurer = { width: text => text.length * 0.5, baseline: 0.8 }
const continued = (heading: string) => `${heading} (suite)`

function rows(count: number, options: { heading?: (i: number) => string; month?: (i: number) => number } = {}) {
  return Array.from({ length: count }, (_, index) => {
    const month = options.month?.(index) ?? 1 + Math.floor(index / 4)
    const monthText = String(month).padStart(2, '0')
    return {
      id: index + 1,
      kindId: 10,
      heading: options.heading?.(index) ?? 'Réunion de service',
      month: `2027-${monthText}`,
      monthLabel: `Mois ${monthText} 2027`,
      date: `mardi ${index + 1} mars 2027 · 09:30`,
      shortDate: `mar. ${index + 1} mars`,
      time: '09:30',
      values: ['Salle des Tilleuls', 'Sur place'],
      people: [],
      restricted: false,
    } satisfies EventsListRow
  })
}

function planOf(
  input: Partial<Parameters<typeof fitEventsListSheet>[0]> & Pick<Parameters<typeof fitEventsListSheet>[0], 'rows'>,
): EventsListSheetPlan {
  return fitEventsListSheet({
    shape: 'headings' as EventsListShape,
    dateBlock: 'below',
    text: [],
    measurer,
    continued,
    ...input,
  })
}

/** The entries that carry a row's dates: a shared-values line of a heading group carries none. */
function datedEntriesOf(plan: EventsListSheetPlan): SheetEntry[] {
  return entriesOf(plan).filter(entry => entry.unit.dates.length > 0)
}

/** Every entry in reading order: page, then column, then its place. */
function entriesOf(plan: EventsListSheetPlan): SheetEntry[] {
  return plan.pages.flatMap(page => page.columns.flat())
}

describe('fitEventsListSheet', () => {
  it('holds a short list on one page at the largest size', () => {
    const plan = planOf({ rows: rows(3) })
    expect(plan.pages).toHaveLength(1)
    expect(plan.size).toBe(12)
    expect(datedEntriesOf(plan)).toHaveLength(3)
  })

  it('prints every row once, in date order, over however many pages a long list needs', () => {
    const input = rows(120)
    const plan = planOf({ rows: input, shape: 'compact' })
    const printed = entriesOf(plan).map(entry => entry.unit.values[0])
    expect(printed).toHaveLength(120)
    expect(plan.pages.length).toBeGreaterThan(1)
    expect(printed[0]).toContain('mar. 1 mars')
    expect(printed[119]).toContain('mar. 120 mars')
  })

  it('takes a smaller size when that is what keeps the list on the fewest pages', () => {
    const short = planOf({ rows: rows(20), shape: 'compact' })
    const long = planOf({ rows: rows(200), shape: 'compact' })
    expect(short.size).toBe(12)
    expect(long.size).toBeLessThan(12)
    expect(long.size).toBeGreaterThanOrEqual(9)
  })

  it('opens a compact list on two columns only when two columns take fewer pages', () => {
    const plan = planOf({ rows: rows(150), shape: 'compact' })
    expect(plan.columnCount).toBe(2)
    expect(planOf({ rows: rows(2), shape: 'compact' }).columnCount).toBe(1)
  })

  it('says « (suite) » on the heading of a group that continues on the next column or page', () => {
    const plan = planOf({ rows: rows(150), shape: 'compact' })
    const heads = entriesOf(plan)
      .map(entry => entry.head)
      .filter((head): head is string => head != null)
    expect(heads.some(head => head.endsWith('(suite)'))).toBe(true)
    expect(heads[0]).toBe('Mois 01 2027')
  })

  it('carries a heading group over the pages whole, with its entries kept together', () => {
    const many = rows(90, { heading: () => 'Réunion de service', month: () => 1 })
    const plan = planOf({ rows: many, shape: 'headings' })
    expect(plan.pages.length).toBeGreaterThan(1)
    expect(datedEntriesOf(plan)).toHaveLength(90)
  })

  it('places the date block at the left without losing a row', () => {
    const plan = planOf({ rows: rows(6), shape: 'headings', dateBlock: 'left' })
    expect(entriesOf(plan)).toHaveLength(6)
  })

  it('puts the text block under the last page’s entries, or on a page of its own when it does not fit', () => {
    const text: EventsListTextBlock[] = [{ id: 0, kind: 'paragraph', text: 'Consignes' }]
    const plan = planOf({ rows: rows(3), text })
    expect(plan.pages.at(-1)?.text).toEqual(text)
    const full = planOf({ rows: rows(40), shape: 'compact', text })
    expect(full.pages.flatMap(page => page.text)).toEqual(text)
  })

  it('plans nothing but the text for a list with no event', () => {
    const plan = planOf({ rows: [] })
    expect(plan.pages).toHaveLength(1)
    expect(entriesOf(plan)).toEqual([])
  })
})
