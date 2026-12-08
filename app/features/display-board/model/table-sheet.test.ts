import { describe, expect, it } from 'vitest'
import type { TableHolders } from '~/features/display-board/model/table-holders'
import {
  addMonths,
  planTable,
  printablePlan,
  type TableConfig,
  type TableEvent,
  tableWindow,
} from '~/features/display-board/model/table-sheet'

const TZ = 'Pacific/Noumea'
const LOCALE = 'fr'
// Wednesday 2 December 2026, 09:00 in Nouméa: the week runs Monday 30 November to Sunday 6 December.
const NOW = new Date('2026-12-01T22:00:00Z')

const ANNA = { firstname: 'Anna', lastname: 'Martin', anonymizedAt: null }

function config(overrides: Partial<TableConfig> = {}): TableConfig {
  return { kindId: 1, scheduleTemplateId: 2, orientation: 'duties', months: 3, text: '', ...overrides }
}

function options(holders: TableHolders = 'people') {
  return { timeZone: TZ, locale: LOCALE, now: NOW, holders }
}

/** A whole-day event from `first` to `last` (yyyy-mm-dd), in Nouméa. */
function span(id: number, first: string, last: string, overrides: Partial<TableEvent> = {}): TableEvent {
  return {
    id,
    startDate: new Date(`${first}T00:00:00+11:00`),
    endDate: new Date(`${last}T23:59:00+11:00`),
    restricted: false,
    markers: [],
    duties: [],
    ...overrides,
  }
}

describe('tableWindow', () => {
  it('starts on the first day of the current month and runs three months by default', () => {
    expect(tableWindow(NOW, TZ, 3)).toEqual({ start: '2026-12-01', end: '2027-03-01' })
  })

  it('runs six or twelve months from the same first day', () => {
    expect(tableWindow(NOW, TZ, 6)).toEqual({ start: '2026-12-01', end: '2027-06-01' })
    expect(tableWindow(NOW, TZ, 12)).toEqual({ start: '2026-12-01', end: '2027-12-01' })
  })

  it('reads the month in the congregation’s zone, not the UTC one', () => {
    const justAfterMidnight = new Date('2026-11-30T14:30:00Z') // 1 December 01:30 in Nouméa
    expect(tableWindow(justAfterMidnight, TZ, 3).start).toBe('2026-12-01')
  })

  it('adds months across a year', () => {
    expect(addMonths('2026-11-01', 3)).toBe('2027-02-01')
    expect(addMonths('2026-12-01', 12)).toBe('2027-12-01')
  })
})

describe('planTable: rows', () => {
  it('labels a weekend by its two days, and a week by its span within one month', () => {
    const plan = planTable(
      [span(1, '2026-12-05', '2026-12-06'), span(2, '2026-12-07', '2026-12-13')],
      config(),
      options(),
    )
    expect(plan.rows.map(row => row.label)).toEqual(['5 – 6 déc.', '7 – 13 déc.'])
    expect(plan.rows.map(row => row.weekend)).toEqual([true, false])
  })

  it('reads a span across two months with both months, and a single day with its day', () => {
    const plan = planTable(
      [span(1, '2026-12-28', '2027-01-03'), span(2, '2026-12-12', '2026-12-12')],
      config(),
      options(),
    )
    expect(plan.rows.map(row => row.label)).toEqual(['12 déc.', '28 déc. – 3 janv.'])
  })

  it('heads the first column « Week-end » only when every row is a weekend', () => {
    const weekends = planTable([span(1, '2026-12-05', '2026-12-06')], config(), options())
    const mixed = planTable(
      [span(1, '2026-12-05', '2026-12-06'), span(2, '2026-12-07', '2026-12-13')],
      config(),
      options(),
    )
    expect(weekends.rowHead).toBe('weekend')
    expect(mixed.rowHead).toBe('week')
  })

  it('marks the week of today as current, and a week before it as past', () => {
    const plan = planTable(
      [span(3, '2026-12-07', '2026-12-13'), span(1, '2026-11-30', '2026-12-06')],
      config(),
      options(),
    )
    expect(plan.rows.map(row => [row.id, row.current, row.past])).toEqual([
      [1, true, false],
      [3, false, false],
    ])
    const later = planTable([span(1, '2026-11-30', '2026-12-06')], config(), {
      ...options(),
      now: new Date('2026-12-15T22:00:00Z'),
    })
    expect(later.rows[0]?.past).toBe(true)
  })

  it('keeps the markers on their row and sorts the rows by date', () => {
    const plan = planTable(
      [span(2, '2026-12-07', '2026-12-13', { markers: ['Nettoyage'] }), span(1, '2026-11-30', '2026-12-06')],
      config(),
      options(),
    )
    expect(plan.rows.map(row => [row.id, row.markers])).toEqual([
      [1, []],
      [2, ['Nettoyage']],
    ])
  })

  it('gives a plan with no rows nothing to print', () => {
    const plan = planTable([], config(), options())
    expect(plan.rows).toEqual([])
    expect(plan.columns).toEqual([])
  })
})

describe('planTable: tasks orientation', () => {
  it('makes one column per task of the schedule, with the holder of each in its cell', () => {
    const plan = planTable(
      [
        span(1, '2026-11-30', '2026-12-06', {
          duties: [
            { order: 0, name: 'Accueil', holder: { kind: 'person', person: ANNA, memberId: 7 } },
            { order: 1, name: 'Parking', holder: { kind: 'text', text: 'Autre congrégation' } },
            { order: 2, name: 'Clés', holder: null },
          ],
        }),
      ],
      config(),
      options(),
    )
    expect(plan.columns.map(column => column.label)).toEqual(['Accueil', 'Parking', 'Clés'])
    expect(plan.rows[0]?.cells.map(cell => cell.text)).toEqual(['Anna M.', 'Autre congrégation', null])
    expect(plan.rows[0]?.cells[0]).toMatchObject({ person: ANNA, memberId: 7 })
  })

  it('prints the markers beside the first task held', () => {
    const plan = planTable(
      [
        span(1, '2026-11-30', '2026-12-06', {
          markers: ['Nettoyage hebdomadaire'],
          duties: [
            { order: 0, name: 'Clés', holder: null },
            { order: 1, name: 'Accueil', holder: { kind: 'text', text: 'Paul' } },
          ],
        }),
      ],
      config(),
      options(),
    )
    expect(plan.rows[0]?.markers).toEqual(['Nettoyage hebdomadaire'])
  })
})

describe('planTable: groups orientation', () => {
  function groupEvent(id: number, first: string, last: string, groups: [number, string, string][]) {
    return span(id, first, last, {
      duties: groups.map(([groupId, name, task], order) => ({
        order,
        name: task,
        holder: { kind: 'group' as const, id: groupId, name, mine: false },
      })),
    })
  }

  it('makes one column per group that holds a task, in name order, with the task it takes in each row', () => {
    const plan = planTable(
      [
        groupEvent(1, '2026-11-30', '2026-12-06', [
          [1, 'Est', 'Point 1'],
          [2, 'Nord', 'Point 2'],
        ]),
        groupEvent(2, '2026-12-07', '2026-12-13', [[2, 'Nord', 'Point 1']]),
      ],
      config({ orientation: 'groups' }),
      options('groups'),
    )
    expect(plan.orientation).toBe('groups')
    expect(plan.columns.map(column => column.label)).toEqual(['EST', 'NORD'])
    expect(plan.rows.map(row => row.cells.map(cell => cell.text))).toEqual([
      ['Point 1', 'Point 2'],
      [null, 'Point 1'],
    ])
  })

  it('prints one column per task instead when a row holds a person or a text, even on a schedule held by groups', () => {
    const plan = planTable(
      [
        span(1, '2026-11-30', '2026-12-06', {
          duties: [{ order: 0, name: 'Accueil', holder: { kind: 'text', text: 'Autre congrégation' } }],
        }),
      ],
      config({ orientation: 'groups' }),
      options('groups'),
    )
    expect(plan.orientation).toBe('duties')
  })

  it('prints one column per task instead when the schedule is not held by groups only', () => {
    const plan = planTable(
      [groupEvent(1, '2026-11-30', '2026-12-06', [[1, 'Est', 'Point 1']])],
      config({ orientation: 'groups' }),
      options('people'),
    )
    expect(plan.orientation).toBe('duties')
  })
})

describe('printablePlan', () => {
  it('leaves out the rows that never print', () => {
    const plan = planTable(
      [span(1, '2026-11-30', '2026-12-06'), span(2, '2026-12-07', '2026-12-13', { restricted: true })],
      config(),
      options(),
    )
    expect(printablePlan(plan).rows.map(row => row.id)).toEqual([1])
  })

  it('drops a group column that holds nothing in the rows that print', () => {
    const event = (id: number, first: string, last: string, group: number, name: string, restricted = false) =>
      span(id, first, last, {
        restricted,
        duties: [{ order: 0, name: 'Point', holder: { kind: 'group', id: group, name, mine: false } }],
      })
    const plan = planTable(
      [event(1, '2026-11-30', '2026-12-06', 1, 'Est'), event(2, '2026-12-07', '2026-12-13', 2, 'Nord', true)],
      config({ orientation: 'groups' }),
      options('groups'),
    )
    const printed = printablePlan(plan)
    expect(printed.columns.map(column => column.label)).toEqual(['EST'])
    expect(printed.rows.map(row => row.cells.length)).toEqual([1])
  })
})

describe('planTable: text block', () => {
  it('prints the text block as paragraphs and lists, as the list document does', () => {
    const plan = planTable(
      [span(1, '2026-11-30', '2026-12-06')],
      config({ text: 'Clés chez Paul.\n- Balai\n- Sacs' }),
      options(),
    )
    expect(plan.text.map(block => block.kind)).toEqual(['paragraph', 'list'])
  })
})
