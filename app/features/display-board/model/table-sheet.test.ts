import { describe, expect, it } from 'vitest'
import { planTable, type TableConfig, type TableEvent, tableWindow } from '~/features/display-board/model/table-sheet'

const TZ = 'Pacific/Noumea'
const LOCALE = 'fr'
// Wednesday 2 December 2026, 09:00 in Nouméa: the week runs Monday 30 November to Sunday 6 December.
const NOW = new Date('2026-12-01T22:00:00Z')

const ANNA = { firstname: 'Anna', lastname: 'Martin', anonymizedAt: null }

function config(overrides: Partial<TableConfig> = {}): TableConfig {
  return {
    kindId: 1,
    scheduleTemplateId: 2,
    orientation: 'duties',
    rowLabel: 'week',
    range: 'next-12-weeks',
    text: '',
    ...overrides,
  }
}

/** A whole-day cleaning week, Monday to Sunday, in Nouméa. */
function week(id: number, monday: string, sunday: string, overrides: Partial<TableEvent> = {}): TableEvent {
  return {
    id,
    startDate: new Date(`${monday}T00:00:00+11:00`),
    endDate: new Date(`${sunday}T23:59:00+11:00`),
    restricted: false,
    markers: [],
    notes: [],
    duties: [],
    ...overrides,
  }
}

describe('tableWindow', () => {
  it('starts on the Monday of the current week and runs twelve weeks by default', () => {
    expect(tableWindow(NOW, TZ, 'next-12-weeks')).toEqual({ start: '2026-11-30', end: '2027-02-22' })
  })

  it('runs from the current week to the end of the service year (August)', () => {
    expect(tableWindow(NOW, TZ, 'service-year')).toEqual({ start: '2026-11-30', end: '2027-09-01' })
  })

  it('counts the service year of a date before September from the year before', () => {
    const summer = new Date('2027-07-14T09:00:00+11:00')
    expect(tableWindow(summer, TZ, 'service-year')).toEqual({ start: '2027-07-12', end: '2027-09-01' })
  })
})

describe('planTable: rows', () => {
  it('labels a week by its span, and a same-month span by its days alone', () => {
    const plan = planTable([week(1, '2026-11-30', '2026-12-06'), week(2, '2026-12-05', '2026-12-06')], config(), {
      timeZone: TZ,
      locale: LOCALE,
      now: NOW,
    })
    expect(plan.rows.map(row => row.label)).toEqual(['30 nov. – 6 déc.', '5 – 6 déc.'])
  })

  it('labels a row by its first day when the document says so', () => {
    const plan = planTable([week(1, '2026-11-30', '2026-12-06')], config({ rowLabel: 'day' }), {
      timeZone: TZ,
      locale: LOCALE,
      now: NOW,
    })
    expect(plan.rows.map(row => row.label)).toEqual(['30 nov.'])
  })

  it('marks the week of today as the current row and sorts the rows by date', () => {
    const plan = planTable([week(3, '2026-12-07', '2026-12-13'), week(1, '2026-11-30', '2026-12-06')], config(), {
      timeZone: TZ,
      locale: LOCALE,
      now: NOW,
    })
    expect(plan.rows.map(row => [row.id, row.current])).toEqual([
      [1, true],
      [3, false],
    ])
  })

  it('keeps the markers and the per-week instructions on their row', () => {
    const plan = planTable(
      [week(1, '2026-11-30', '2026-12-06', { markers: ['Nettoyage hebdomadaire'], notes: ['Clés chez Paul'] })],
      config(),
      { timeZone: TZ, locale: LOCALE, now: NOW },
    )
    expect(plan.rows[0]).toMatchObject({ markers: ['Nettoyage hebdomadaire'], notes: ['Clés chez Paul'] })
  })

  it('gives a plan with no rows nothing to print', () => {
    const plan = planTable([], config(), { timeZone: TZ, locale: LOCALE, now: NOW })
    expect(plan.rows).toEqual([])
    expect(plan.columns).toEqual([])
  })
})

describe('planTable: duties orientation', () => {
  it('makes one column per duty of the schedule, with the assignee in each cell', () => {
    const plan = planTable(
      [
        week(1, '2026-11-30', '2026-12-06', {
          duties: [{ order: 0, name: 'Groupe chargé', holder: { kind: 'group', id: 7, name: 'centre', mine: false } }],
        }),
        week(2, '2026-12-07', '2026-12-13', {
          duties: [{ order: 0, name: 'Groupe chargé', holder: { kind: 'group', id: 8, name: 'est', mine: false } }],
        }),
      ],
      config(),
      { timeZone: TZ, locale: LOCALE, now: NOW },
    )
    expect(plan.columns.map(column => column.label)).toEqual(['Groupe chargé'])
    expect(plan.rows.map(row => row.cells.map(cell => cell.text))).toEqual([['CENTRE'], ['EST']])
  })

  it('writes a person as first and last name, and a text as written', () => {
    const plan = planTable(
      [
        week(1, '2026-11-30', '2026-12-06', {
          duties: [
            { order: 0, name: 'Accueil', holder: { kind: 'person', person: ANNA, memberId: 7 } },
            { order: 1, name: 'Parking', holder: { kind: 'text', text: 'Autre congrégation' } },
          ],
        }),
      ],
      config(),
      { timeZone: TZ, locale: LOCALE, now: NOW },
    )
    expect(plan.rows[0]?.cells).toEqual([
      { text: 'Anna MARTIN', person: ANNA, memberId: 7, mine: false },
      { text: 'Autre congrégation', person: null, memberId: null, mine: false },
    ])
  })

  it('leaves a duty nobody holds empty', () => {
    const plan = planTable(
      [week(1, '2026-11-30', '2026-12-06', { duties: [{ order: 0, name: 'Groupe chargé', holder: null }] })],
      config(),
      { timeZone: TZ, locale: LOCALE, now: NOW },
    )
    expect(plan.rows[0]?.cells[0]?.text).toBeNull()
  })
})

describe('planTable: groups orientation', () => {
  it('makes one column per group, with the duty it takes in each row', () => {
    const plan = planTable(
      [
        week(1, '2026-12-05', '2026-12-06', {
          duties: [
            { order: 0, name: 'Marché couvert', holder: { kind: 'group', id: 3, name: 'centre', mine: false } },
            { order: 1, name: 'Gare', holder: { kind: 'group', id: 4, name: 'est', mine: true } },
          ],
        }),
        week(2, '2026-12-12', '2026-12-13', {
          duties: [{ order: 0, name: 'Gare', holder: { kind: 'group', id: 3, name: 'centre', mine: false } }],
        }),
      ],
      config({ orientation: 'groups' }),
      { timeZone: TZ, locale: LOCALE, now: NOW },
    )
    expect(plan.columns.map(column => column.label)).toEqual(['CENTRE', 'EST'])
    expect(plan.rows.map(row => row.cells.map(cell => cell.text))).toEqual([
      ['Marché couvert', 'Gare'],
      ['Gare', null],
    ])
    expect(plan.rows[0]?.cells[1]).toMatchObject({ mine: true })
  })

  it('reads a group without a point as empty, and ignores duties held by people', () => {
    const plan = planTable(
      [
        week(1, '2026-12-05', '2026-12-06', {
          duties: [{ order: 0, name: 'Gare', holder: { kind: 'person', person: ANNA, memberId: 7 } }],
        }),
      ],
      config({ orientation: 'groups' }),
      { timeZone: TZ, locale: LOCALE, now: NOW },
    )
    expect(plan.columns).toEqual([])
    expect(plan.rows[0]?.cells).toEqual([])
  })
})

describe('planTable: text block', () => {
  it('prints the text block as paragraphs and lists, as the list document does', () => {
    const plan = planTable(
      [week(1, '2026-11-30', '2026-12-06')],
      config({ text: 'Clés chez Paul.\n- Balai\n- Sacs' }),
      {
        timeZone: TZ,
        locale: LOCALE,
        now: NOW,
      },
    )
    expect(plan.text.map(block => block.kind)).toEqual(['paragraph', 'list'])
  })
})
