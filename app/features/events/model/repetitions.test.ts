import { describe, expect, it } from 'vitest'
import { changeParts, filterRepetitionGroups } from './repetitions'
import type { RepetitionGroup, RepetitionRow } from './repetitions.type'

const row = (overrides: Partial<RepetitionRow> = {}): RepetitionRow => ({
  id: 1,
  weekDay: 3,
  startTime: '09:30',
  endTime: '11:00',
  name: null,
  validFrom: '2026-11-04',
  validUntil: null,
  ended: false,
  next: null,
  chainEnd: null,
  upcomingEvents: 0,
  ownEvents: 0,
  ...overrides,
})

const group = (id: number, name: string, rows: RepetitionRow[]): RepetitionGroup => ({
  kind: { id, name, color: '#000000', wholeDays: false, durationDays: 1 },
  rows,
})

const groups = [
  group(1, 'Réunion de semaine', [row({ id: 10, weekDay: 4 })]),
  group(2, 'Réunion pour la prédication', [
    row({ id: 20, name: 'Salle du Royaume' }),
    row({ id: 21, name: 'Chez un proclamateur', weekDay: 1 }),
  ]),
]

describe('filterRepetitionGroups', () => {
  it('keeps every group with no search and no kind chosen', () => {
    expect(filterRepetitionGroups(groups, { query: '', kinds: [] })).toEqual(groups)
  })

  it('finds a repetition by its own name, ignoring case and accents, and drops the kinds left empty', () => {
    const found = filterRepetitionGroups(groups, { query: 'SALLE du royaume', kinds: [] })
    expect(found.map(each => [each.kind.id, each.rows.map(r => r.id)])).toEqual([[2, [20]]])
    expect(filterRepetitionGroups(groups, { query: 'proclamateur', kinds: [] })[0]?.rows.map(r => r.id)).toEqual([21])
  })

  it('finds every repetition of a kind by the kind’s name', () => {
    const found = filterRepetitionGroups(groups, { query: 'predication', kinds: [] })
    expect(found.map(each => each.rows.map(r => r.id))).toEqual([[20, 21]])
  })

  it('keeps only the kinds chosen', () => {
    expect(filterRepetitionGroups(groups, { query: '', kinds: [1] }).map(each => each.kind.id)).toEqual([1])
  })
})

describe('changeParts', () => {
  const change = (overrides: Partial<NonNullable<RepetitionRow['next']>>) => ({
    id: 2,
    validFrom: '2026-12-09',
    weekDay: 3,
    startTime: '09:30',
    endTime: '11:00',
    name: null,
    ...overrides,
  })

  it('names only what changes: the new hours', () => {
    expect(changeParts(row(), change({ startTime: '10:00', endTime: '11:30' }))).toEqual({
      weekDay: null,
      hours: { start: '10:00', end: '11:30' },
      name: null,
    })
  })

  it('names a new weekday and a new name, and the hours only when they change', () => {
    expect(changeParts(row({ name: 'A' }), change({ weekDay: 4, name: 'B' }))).toEqual({
      weekDay: 4,
      hours: null,
      name: 'B',
    })
  })
})
