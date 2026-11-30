import { describe, expect, it } from 'vitest'
import { addDays, eventDatesOf, formatDays, formatEventWhen, lastDayOf } from './event-days'

// An event's dates from its kind (D14, D59): a moment in the day at the kind's hours, or whole days from 00:00 on its
// first day to 23:59 on its last, in the congregation's zone.

const PARIS = 'Europe/Paris'
const moment = { wholeDays: false, durationDays: 1, startTime: '19:00', endTime: '20:45' }
const week = { wholeDays: true, durationDays: 7, startTime: '19:00', endTime: '21:00' }

describe('addDays', () => {
  it('moves a local day, across months and years', () => {
    expect(addDays('2026-11-30', 6)).toBe('2026-12-06')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
  })
})

describe('lastDayOf', () => {
  it('is the first day plus the kind’s days less one', () => {
    expect(lastDayOf(week, '2026-11-30')).toBe('2026-12-06')
    expect(lastDayOf(moment, '2026-11-30')).toBe('2026-11-30')
  })
})

describe('eventDatesOf', () => {
  it('gives a moment the kind’s hours on its day', () => {
    expect(eventDatesOf(moment, '2026-12-03', PARIS)).toEqual({
      startDate: new Date('2026-12-03T18:00:00Z'),
      endDate: new Date('2026-12-03T19:45:00Z'),
      allDay: false,
    })
  })

  it('gives whole days from the first day’s start to the last day’s end, its own last day if given', () => {
    expect(eventDatesOf(week, '2026-11-30', PARIS)).toEqual({
      startDate: new Date('2026-11-29T23:00:00Z'),
      endDate: new Date('2026-12-06T22:59:00Z'),
      allDay: true,
    })
    // A convention lasting a day longer than its kind (D59).
    expect(eventDatesOf(week, '2026-11-30', PARIS, '2026-12-07').endDate).toEqual(new Date('2026-12-07T22:59:00Z'))
  })

  it('never ends whole days before they start', () => {
    expect(eventDatesOf(week, '2026-11-30', PARIS, '2026-11-20').endDate).toEqual(new Date('2026-11-30T22:59:00Z'))
  })
})

describe('formatDays', () => {
  const short = { weekday: 'short', day: 'numeric', month: 'short' } as const
  it('writes whole days as a range, and one day alone', () => {
    const week = eventDatesOf({ wholeDays: true, durationDays: 7, startTime: '', endTime: '' }, '2026-11-30', PARIS)
    expect(formatDays(week.startDate, week.endDate, PARIS, 'fr', short)).toBe('lun. 30 nov. → dim. 6 déc.')
    const one = eventDatesOf({ wholeDays: true, durationDays: 1, startTime: '', endTime: '' }, '2027-02-07', PARIS)
    expect(formatDays(one.startDate, one.endDate, PARIS, 'fr', short)).toBe('dim. 7 févr.')
  })
})

describe('formatEventWhen', () => {
  it('writes a moment’s day and hours, and whole days as their range alone', () => {
    const meeting = eventDatesOf(moment, '2026-12-03', PARIS)
    expect(formatEventWhen(meeting, PARIS, 'fr')).toEqual(['jeudi 3 décembre 2026', '19:00 – 20:45'])
    expect(formatEventWhen(eventDatesOf(week, '2026-11-30', PARIS), PARIS, 'fr')).toEqual([
      'lundi 30 novembre 2026 → dimanche 6 décembre 2026',
    ])
  })
})
