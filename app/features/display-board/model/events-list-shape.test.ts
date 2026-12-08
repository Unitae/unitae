import { describe, expect, it } from 'vitest'
import {
  AUTO_HEADINGS_MAX_EVENTS,
  compactLineOf,
  compactNamesHeadings,
  groupRowsOf,
  printedCountOf,
  resolveEventsListShape,
  sharedValuesOf,
} from './events-list-shape'
import type { EventsListRow } from './events-list-sheet'

const DISCOURS_LINE = /^Discours · /

function row(overrides: Partial<EventsListRow> & Pick<EventsListRow, 'id'>): EventsListRow {
  return {
    kindId: 10,
    heading: 'Mémorial',
    month: '2027-03',
    monthLabel: 'Mars 2027',
    date: 'lundi 22 mars 2027 · 19:30',
    shortDate: 'lun. 22 mars',
    time: '19:30',
    values: ['Salle des Tilleuls', 'Sur place'],
    people: [],
    restricted: false,
    ...overrides,
  }
}

describe('resolveEventsListShape', () => {
  it('keeps the admin’s choice when there is one', () => {
    expect(resolveEventsListShape('headings', 500)).toBe('headings')
    expect(resolveEventsListShape('compact', 1)).toBe('compact')
  })

  it('picks the headings up to the threshold, and the compact list beyond it', () => {
    expect(AUTO_HEADINGS_MAX_EVENTS).toBe(10)
    expect(resolveEventsListShape('auto', 0)).toBe('headings')
    expect(resolveEventsListShape('auto', 10)).toBe('headings')
    expect(resolveEventsListShape('auto', 11)).toBe('compact')
  })
})

describe('printedCountOf', () => {
  it('counts only the events for everyone, which is what paper prints', () => {
    expect(printedCountOf([row({ id: 1 }), row({ id: 2, restricted: true }), row({ id: 3 })])).toBe(2)
  })
})

describe('groupRowsOf', () => {
  it('gathers the events of one name and type under one heading, each where its first event falls', () => {
    const groups = groupRowsOf(
      [
        row({ id: 1, heading: 'Discours', kindId: 10 }),
        row({ id: 2, heading: 'Mémorial', kindId: 20 }),
        row({ id: 3, heading: 'Mémorial', kindId: 20 }),
        row({ id: 4, heading: 'Mémorial', kindId: 30 }),
      ],
      'headings',
    )
    expect(groups.map(group => [group.heading, group.rows.map(r => r.id)])).toEqual([
      ['Discours', [1]],
      ['Mémorial', [2, 3]],
      ['Mémorial', [4]],
    ])
  })

  it('groups a compact list by month, each month’s heading its label', () => {
    const groups = groupRowsOf(
      [
        row({ id: 1, month: '2027-03', monthLabel: 'Mars 2027' }),
        row({ id: 2, month: '2027-04', monthLabel: 'Avril 2027' }),
      ],
      'compact',
    )
    expect(groups.map(group => group.heading)).toEqual(['Mars 2027', 'Avril 2027'])
  })
})

describe('sharedValuesOf', () => {
  it('shares the values when every row shows the same ones', () => {
    const rows = [row({ id: 1 }), row({ id: 2 })]
    expect(sharedValuesOf(rows)).toEqual(['Salle des Tilleuls', 'Sur place'])
  })

  it('shares nothing when the rows differ, or when there are no values', () => {
    expect(sharedValuesOf([row({ id: 1 }), row({ id: 2, values: ['Stade'] })])).toBeNull()
    expect(sharedValuesOf([row({ id: 1, values: [] })])).toBeNull()
  })
})

describe('compact lines', () => {
  it('reads a line as its short date, hour, then values, joined by « · », without the heading for one type', () => {
    const line = compactLineOf(
      row({ id: 1, shortDate: 'mar. 8 déc.', time: '09:30', values: ['Salle des Tilleuls', 'Sur place'] }),
      false,
    )
    expect(line).toBe('mar. 8 déc. · 09:30 · Salle des Tilleuls · Sur place')
  })

  it('names the heading when the list holds more than one', () => {
    const rows = [row({ id: 1, heading: 'Mémorial' }), row({ id: 2, heading: 'Discours', kindId: 11 })]
    expect(compactNamesHeadings(rows)).toBe(true)
    expect(compactLineOf(rows[1] as EventsListRow, true)).toMatch(DISCOURS_LINE)
    expect(compactNamesHeadings([row({ id: 1 }), row({ id: 2 })])).toBe(false)
  })
})
