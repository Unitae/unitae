import { describe, expect, it } from 'vitest'

import { rowsOfTypes, rowsShown } from './list-rows-shown'
import type { ProgrammeRowData } from './programme-list.type'

const row = (id: number, overrides: Partial<ProgrammeRowData>): ProgrammeRowData => ({
  id,
  name: 'Réunion du week-end',
  startDate: '2027-03-14T09:00:00Z',
  endDate: '2027-03-14T10:45:00Z',
  allDay: false,
  kind: { id: 4, name: 'Réunion du week-end', color: '#2a7' },
  repeated: false,
  schedules: [],
  canAddSchedule: false,
  toPrepare: false,
  over: false,
  awaitingProgramme: false,
  canEdit: false,
  canDelete: false,
  canRelease: false,
  canUnrelease: false,
  printsSlips: false,
  workbook: null,
  ...overrides,
})

const ROWS = [
  row(1, { over: true }),
  row(2, { toPrepare: true }),
  row(3, { name: 'Semaine de nettoyage', kind: { id: 7, name: 'Semaine de nettoyage', color: '#75c' } }),
  row(4, { name: 'Repas de fin d’année', kind: { id: 5, name: 'Autre évènement', color: '#999' } }),
  // Imported without a type.
  row(5, { name: 'Visite', kind: null }),
]
const KINDS = ['4', '5', '7']
const ids = (rows: ProgrammeRowData[]) => rows.map(each => each.id)

describe('the rows the events list shows', () => {
  it('keeps what each view reads', () => {
    expect(ids(rowsShown(ROWS, { view: 'upcoming', types: [], query: '', kinds: KINDS }))).toEqual([2, 3, 4, 5])
    expect(ids(rowsShown(ROWS, { view: 'prepare', types: [], query: '', kinds: KINDS }))).toEqual([2])
    expect(ids(rowsShown(ROWS, { view: 'past', types: [], query: '', kinds: KINDS }))).toEqual([1])
  })

  it('keeps the types chosen, and an event without a type, which no type filter can name', () => {
    expect(ids(rowsShown(ROWS, { view: 'upcoming', types: ['7'], query: '', kinds: KINDS }))).toEqual([3, 5])
  })

  // As the filters' own rule: a value no option knows filters nothing (filter-fields.ts).
  it('filters nothing on a type it does not offer: deleted, or private to the reader', () => {
    expect(ids(rowsShown(ROWS, { view: 'upcoming', types: ['12'], query: '', kinds: KINDS }))).toEqual([2, 3, 4, 5])
    expect(ids(rowsShown(ROWS, { view: 'upcoming', types: ['12', '5'], query: '', kinds: KINDS }))).toEqual([4, 5])
  })

  it('finds an event by its name or its type’s, whatever the case and accents', () => {
    expect(ids(rowsShown(ROWS, { view: 'upcoming', types: [], query: 'REPAS', kinds: KINDS }))).toEqual([4])
    expect(ids(rowsShown(ROWS, { view: 'upcoming', types: [], query: 'autre evenement', kinds: KINDS }))).toEqual([4])
    expect(ids(rowsShown(ROWS, { view: 'upcoming', types: [], query: 'zzz', kinds: KINDS }))).toEqual([])
  })
})

describe('the rows of the types chosen, as the calendar reads them', () => {
  it('keeps every view, the types chosen and an event without a type', () => {
    expect(ids(rowsOfTypes(ROWS, ['7'], KINDS))).toEqual([3, 5])
    expect(ids(rowsOfTypes(ROWS, [], KINDS))).toEqual([1, 2, 3, 4, 5])
  })

  it('filters nothing on a type it does not offer', () => {
    expect(ids(rowsOfTypes(ROWS, ['99'], KINDS))).toEqual([1, 2, 3, 4, 5])
  })
})
