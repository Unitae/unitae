import { describe, expect, it } from 'vitest'

import { combineLocalDateTime } from '~/shared/utils/event-time'

import { agendaDays, calendarWeek, marksOf, mergedGroups, weekCalendar } from './week-calendar'

const PARIS = 'Europe/Paris'
const MONDAY = '2026-11-30'

let nextId = 1
function timed(day: string, start: string, end: string, timeZone = PARIS, extra: Partial<Row> = {}) {
  return row({
    startDate: combineLocalDateTime(day, start, timeZone),
    endDate: combineLocalDateTime(day, end, timeZone),
    ...extra,
  })
}
function wholeDays(first: string, last: string, extra: Partial<Row> = {}) {
  return row({
    startDate: combineLocalDateTime(first, '00:00', PARIS),
    endDate: combineLocalDateTime(last, '23:59', PARIS),
    allDay: true,
    ...extra,
  })
}
type Row = {
  id: number
  name: string
  kind: { id: number } | null
  startDate: Date
  endDate: Date
  allDay: boolean
  schedules: { published: boolean }[]
  unpublished: boolean
}
function row(fields: Partial<Row> & Pick<Row, 'startDate' | 'endDate'>): Row {
  return {
    id: nextId++,
    name: 'Prédication par groupe',
    kind: { id: 3 },
    allDay: false,
    schedules: [{ published: true }],
    unpublished: false,
    ...fields,
  }
}

describe('calendarWeek', () => {
  it('opens on the week of the day asked, by its Monday', () => {
    expect(calendarWeek('2026-12-03', '2026-11-20')).toBe(MONDAY)
    expect(calendarWeek(MONDAY, '2026-11-20')).toBe(MONDAY)
  })

  it('opens on the week under way without a day, or with one that is not a day', () => {
    expect(calendarWeek(null, '2026-12-06')).toBe(MONDAY)
    expect(calendarWeek('2026-13-40', '2026-12-06')).toBe(MONDAY)
    expect(calendarWeek('next', '2026-12-01')).toBe(MONDAY)
  })
})

describe('marksOf', () => {
  it('is dashed while a schedule the reader sees is a draft', () => {
    expect(marksOf({ schedules: [{ published: true }, { published: false }], unpublished: false })).toEqual({
      draft: true,
      noSchedule: false,
    })
  })

  it('is grey while the reader sees no schedule, and dashed too while the event itself awaits publishing', () => {
    expect(marksOf({ schedules: [], unpublished: false })).toEqual({ draft: false, noSchedule: true })
    expect(marksOf({ schedules: [], unpublished: true })).toEqual({ draft: true, noSchedule: true })
  })

  it('carries no mark once every schedule seen is published', () => {
    expect(marksOf({ schedules: [{ published: true }], unpublished: false })).toEqual({
      draft: false,
      noSchedule: false,
    })
  })
})

describe('weekCalendar', () => {
  it('lists the seven days from Monday to Sunday', () => {
    expect(weekCalendar([], MONDAY, PARIS).days).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ])
  })

  describe('the band of whole days', () => {
    it('spans the days an event of whole days covers in the week', () => {
      const cleaning = wholeDays(MONDAY, '2026-12-06')
      const witnessing = wholeDays('2026-12-05', '2026-12-06')
      const { band, lanes, timed: days } = weekCalendar([cleaning, witnessing], MONDAY, PARIS)
      expect(band.map(({ row, column, span, lane }) => ({ id: row.id, column, span, lane }))).toEqual([
        { id: cleaning.id, column: 0, span: 7, lane: 0 },
        { id: witnessing.id, column: 5, span: 2, lane: 1 },
      ])
      expect(lanes).toBe(2)
      expect(days.flat()).toEqual([])
    })

    it('starts at Monday an event begun the week before, and says it goes on past Sunday', () => {
      const begun = wholeDays('2026-11-27', '2026-12-02')
      const goesOn = wholeDays('2026-12-04', '2026-12-08')
      const { band } = weekCalendar([begun, goesOn], MONDAY, PARIS)
      expect(band.map(({ column, span, continued, goesOn: after }) => ({ column, span, continued, after }))).toEqual([
        { column: 0, span: 3, continued: true, after: false },
        { column: 4, span: 3, continued: false, after: true },
      ])
    })

    it('shares a lane between events that do not overlap', () => {
      const first = wholeDays(MONDAY, '2026-12-01')
      const later = wholeDays('2026-12-03', '2026-12-04')
      const { band, lanes } = weekCalendar([later, first], MONDAY, PARIS)
      expect(band.map(block => block.lane)).toEqual([0, 0])
      expect(lanes).toBe(1)
    })

    it('has no lane without an event of whole days', () => {
      expect(weekCalendar([timed(MONDAY, '19:00', '20:45')], MONDAY, PARIS).lanes).toBe(0)
    })
  })

  describe('the hours', () => {
    it('places an event in its day at its hours in the congregation’s zone', () => {
      const meeting = timed('2026-12-03', '19:00', '20:45')
      const { timed: days } = weekCalendar([meeting], MONDAY, PARIS)
      expect(days[3]?.map(({ start, end, column, columns }) => ({ start, end, column, columns }))).toEqual([
        { start: 19 * 60, end: 20 * 60 + 45, column: 0, columns: 1 },
      ])
    })

    it('keeps the wall-clock hours on the day the clocks change', () => {
      const monday = '2027-03-22'
      const sunday = timed('2027-03-28', '10:00', '11:45')
      const { timed: days } = weekCalendar([sunday], monday, PARIS)
      expect(days[6]?.map(({ start, end }) => [start, end])).toEqual([[600, 705]])
    })

    it('puts an event in its own day for a zone far from UTC, at the week’s edges', () => {
      const zone = 'Pacific/Auckland'
      const early = timed(MONDAY, '00:30', '01:30', zone)
      const late = timed('2026-12-06', '23:00', '23:30', zone)
      const { timed: days } = weekCalendar([early, late], MONDAY, zone)
      expect(days[0]?.map(block => block.row.id)).toEqual([early.id])
      expect(days[6]?.map(block => block.row.id)).toEqual([late.id])
    })

    it('leaves out an event that started the week before', () => {
      const sunday = timed('2026-11-29', '23:00', '23:59')
      expect(weekCalendar([sunday], MONDAY, PARIS).timed.flat()).toEqual([])
    })

    it('ends at midnight an event that goes past it, stored either way', () => {
      const night = row({
        startDate: combineLocalDateTime('2026-12-02', '23:00', PARIS),
        endDate: combineLocalDateTime('2026-12-03', '00:45', PARIS),
      })
      // A type of hours crossing midnight writes its end on the same day, before its start.
      const backwards = timed('2026-12-04', '23:00', '00:45')
      const { timed: days } = weekCalendar([night, backwards], MONDAY, PARIS)
      expect(days[2]?.map(({ start, end }) => [start, end])).toEqual([[23 * 60, 24 * 60]])
      expect(days[4]?.map(({ start, end }) => [start, end])).toEqual([[23 * 60, 24 * 60]])
      expect(days[3]).toEqual([])
    })

    it('sets events that overlap side by side, and an event alone across the whole day', () => {
      const first = timed('2026-12-02', '09:30', '11:00')
      const beside = timed('2026-12-02', '10:00', '11:00')
      const afternoon = timed('2026-12-02', '14:30', '16:00')
      const { timed: days } = weekCalendar([afternoon, beside, first], MONDAY, PARIS)
      expect(days[2]?.map(({ row, column, columns }) => ({ id: row.id, column, columns }))).toEqual([
        { id: first.id, column: 0, columns: 2 },
        { id: beside.id, column: 1, columns: 2 },
        { id: afternoon.id, column: 0, columns: 1 },
      ])
    })

    it('reuses a column freed earlier in the same overlap', () => {
      const long = timed(MONDAY, '09:00', '12:00')
      const short = timed(MONDAY, '09:00', '10:00')
      const after = timed(MONDAY, '10:00', '11:00')
      const { timed: days } = weekCalendar([long, short, after], MONDAY, PARIS)
      expect(days[0]?.map(({ row, column, columns }) => ({ id: row.id, column, columns }))).toEqual([
        { id: long.id, column: 0, columns: 2 },
        { id: short.id, column: 1, columns: 2 },
        { id: after.id, column: 1, columns: 2 },
      ])
    })

    it('counts a block as at least half an hour long when setting the columns', () => {
      const brief = timed(MONDAY, '09:00', '09:10')
      const next = timed(MONDAY, '09:15', '10:00')
      const { timed: days } = weekCalendar([brief, next], MONDAY, PARIS)
      expect(days[0]?.map(block => block.columns)).toEqual([2, 2])
    })

    it('shows 8:00 to 22:00, widened to the week’s earliest start and latest end', () => {
      expect(weekCalendar([], MONDAY, PARIS).hours).toEqual({ from: 8, to: 22 })
      expect(weekCalendar([timed(MONDAY, '10:00', '11:00')], MONDAY, PARIS).hours).toEqual({ from: 8, to: 22 })
      const early = timed(MONDAY, '07:15', '08:00')
      const late = timed('2026-12-01', '21:00', '22:30')
      expect(weekCalendar([early, late], MONDAY, PARIS).hours).toEqual({ from: 7, to: 23 })
      expect(weekCalendar([timed(MONDAY, '23:00', '00:45')], MONDAY, PARIS).hours).toEqual({ from: 8, to: 24 })
    })

    it('gives each block its marks', () => {
      const draft = timed(MONDAY, '19:00', '20:00', PARIS, { schedules: [{ published: false }] })
      const { timed: days } = weekCalendar([draft], MONDAY, PARIS)
      expect(days[0]?.[0]?.marks).toEqual({ draft: true, noSchedule: false })
    })
  })

  describe('events for groups at the same hours', () => {
    it('merges into one block those of the same type, name and hours, each for groups only', () => {
      const north = timed('2026-12-06', '09:30', '11:00')
      const south = timed('2026-12-06', '09:30', '11:00', PARIS, { schedules: [{ published: false }] })
      const groups = new Map([
        [north.id, ['Nord']],
        [south.id, ['Sud', 'Est']],
      ])
      const { timed: days } = weekCalendar([north, south], MONDAY, PARIS, groups)
      expect(days[6]?.map(block => ({ ids: block.together.map(each => each.row.id), columns: block.columns }))).toEqual(
        [{ ids: [north.id, south.id], columns: 1 }],
      )
      expect(days[6]?.[0]?.together.map(each => each.groups)).toEqual([['Nord'], ['Sud', 'Est']])
      expect(days[6]?.[0]?.marks).toEqual({ draft: true, noSchedule: false })
    })

    it('keeps apart events of another name, another type or other hours', () => {
      const north = timed('2026-12-06', '09:30', '11:00')
      const renamed = timed('2026-12-06', '09:30', '11:00', PARIS, { name: 'Prédication du dimanche' })
      const otherKind = timed('2026-12-06', '09:30', '11:00', PARIS, { kind: { id: 9 } })
      const later = timed('2026-12-06', '10:00', '11:00')
      const groups = new Map([north, renamed, otherKind, later].map(each => [each.id, ['Nord']]))
      const { timed: days } = weekCalendar([north, renamed, otherKind, later], MONDAY, PARIS, groups)
      expect(days[6]?.map(block => block.together.length)).toEqual([1, 1, 1, 1])
    })

    it('never merges an event for everyone, nor marks an event for groups shown alone (D81)', () => {
      const north = timed('2026-12-06', '09:30', '11:00')
      const everyone = timed('2026-12-06', '09:30', '11:00')
      const { timed: days } = weekCalendar([north, everyone], MONDAY, PARIS, new Map([[north.id, ['Nord']]]))
      expect(days[6]?.map(block => block.together)).toEqual([
        [{ row: north, groups: [] }],
        [{ row: everyone, groups: [] }],
      ])
    })

    it('is grey only when no event of the block shows a schedule', () => {
      const bare = timed('2026-12-06', '09:30', '11:00', PARIS, { schedules: [] })
      const held = timed('2026-12-06', '09:30', '11:00')
      const groups = new Map([
        [bare.id, ['Nord']],
        [held.id, ['Sud']],
      ])
      expect(weekCalendar([bare, held], MONDAY, PARIS, groups).timed[6]?.[0]?.marks.noSchedule).toBe(false)
      const alsoBare = timed('2026-12-06', '09:30', '11:00', PARIS, { schedules: [] })
      groups.set(alsoBare.id, ['Sud'])
      expect(weekCalendar([bare, alsoBare], MONDAY, PARIS, groups).timed[6]?.[0]?.marks.noSchedule).toBe(true)
    })
  })

  describe('what the week draws', () => {
    it('draws an event ending as it starts as a short block, never to midnight', () => {
      const instant = timed('2026-12-02', '19:00', '19:00')
      const { timed: days, hours } = weekCalendar([instant], MONDAY, PARIS)
      expect(days[2]?.map(({ start, end }) => [start, end])).toEqual([[19 * 60, 19 * 60]])
      expect(hours).toEqual({ from: 8, to: 22 })
    })

    it('widens the hours to a short event’s drawn end', () => {
      const late = timed(MONDAY, '21:45', '22:00')
      expect(weekCalendar([late], MONDAY, PARIS).hours).toEqual({ from: 8, to: 23 })
    })

    it('lists the events it draws, not one begun the Sunday before that ends on Monday', () => {
      const overnight = row({
        startDate: combineLocalDateTime('2026-11-29', '23:00', PARIS),
        endDate: combineLocalDateTime(MONDAY, '00:45', PARIS),
      })
      const cleaning = wholeDays('2026-11-27', '2026-12-02')
      const meeting = timed('2026-12-03', '19:00', '20:45')
      const { drawn } = weekCalendar([overnight, cleaning, meeting], MONDAY, PARIS)
      expect(drawn.map(each => each.id)).toEqual([cleaning.id, meeting.id])
    })
  })
})

describe('mergedGroups', () => {
  it('keeps the groups of the events that merge, and of no event shown alone', () => {
    const north = timed('2026-12-06', '09:30', '11:00')
    const south = timed('2026-12-06', '09:30', '11:00')
    const alone = timed('2026-12-06', '14:00', '15:00')
    const groups = new Map([
      [north.id, ['Nord']],
      [south.id, ['Sud']],
      [alone.id, ['Est']],
    ])
    expect([...mergedGroups([north, south, alone], groups)]).toEqual([
      [north.id, ['Nord']],
      [south.id, ['Sud']],
    ])
  })

  it('names no group when the events at those hours are of other types or names', () => {
    const north = timed('2026-12-06', '09:30', '11:00')
    const other = timed('2026-12-06', '09:30', '11:00', PARIS, { kind: { id: 9 } })
    const groups = new Map([
      [north.id, ['Nord']],
      [other.id, ['Sud']],
    ])
    expect(mergedGroups([north, other], groups).size).toBe(0)
  })
})

describe('agendaDays', () => {
  it('keeps the days holding something, each with its whole days first, an event of whole days on its first day only', () => {
    const cleaning = wholeDays('2026-11-27', '2026-12-06')
    const witnessing = wholeDays('2026-12-05', '2026-12-06')
    const monday = timed(MONDAY, '09:30', '11:00')
    const late = timed('2026-12-03', '19:00', '20:45')
    const early = timed('2026-12-03', '09:30', '11:00')
    const days = agendaDays(weekCalendar([late, witnessing, monday, cleaning, early], MONDAY, PARIS))
    expect(
      days.map(({ day, whole, timed: blocks }) => ({
        day,
        whole: whole.map(block => block.row.id),
        timed: blocks.map(block => block.row.id),
      })),
    ).toEqual([
      { day: MONDAY, whole: [cleaning.id], timed: [monday.id] },
      { day: '2026-12-03', whole: [], timed: [early.id, late.id] },
      { day: '2026-12-05', whole: [witnessing.id], timed: [] },
    ])
  })

  it('has no day for an empty week', () => {
    expect(agendaDays(weekCalendar([], MONDAY, PARIS))).toEqual([])
  })
})
