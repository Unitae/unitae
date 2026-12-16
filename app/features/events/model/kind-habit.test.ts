import { describe, expect, it } from 'vitest'
import { type HabitRule, hoursOn, kindHabit } from './kind-habit'

const TODAY = '2026-12-02'
let id = 0
const rule = (of: Partial<HabitRule> = {}): HabitRule => ({
  id: ++id,
  weekDay: 4,
  startTime: '19:00',
  endTime: '20:45',
  validFrom: '2026-09-01',
  validUntil: null,
  ...of,
})

describe('kindHabit', () => {
  it('is its one repetition’s day and hours', () => {
    expect(kindHabit([rule()], TODAY)).toEqual({
      count: 1,
      usualDay: 4,
      latestDay: 4,
      startTime: '19:00',
      endTime: '20:45',
    })
  })

  // A type keeps no hours of its own.
  it('is 19:00 to 21:00 and no day for a kind that never came back', () => {
    expect(kindHabit([], TODAY)).toEqual({
      count: 0,
      usualDay: null,
      latestDay: null,
      startTime: '19:00',
      endTime: '21:00',
    })
  })

  it('takes the hours of the latest one in force, whatever their order', () => {
    const rules = [
      rule({ startTime: '17:45', endTime: '18:45', validFrom: '2026-10-01' }),
      rule({ startTime: '09:30', endTime: '11:00', validFrom: '2026-11-01', weekDay: 3 }),
      rule({ startTime: '10:00', endTime: '11:30', validFrom: '2026-09-01' }),
    ]
    for (const order of [rules, [...rules].reverse()]) {
      expect(kindHabit(order, TODAY)).toMatchObject({ startTime: '09:30', endTime: '11:00', latestDay: 3, count: 3 })
    }
    // Two started the same day: the one made last.
    const same = [rule({ startTime: '08:00' }), rule({ startTime: '08:30' })]
    expect(kindHabit(same, TODAY).startTime).toBe('08:30')
  })

  it('has a usual day only when all those in force share it', () => {
    expect(kindHabit([rule({ weekDay: 0 }), rule({ weekDay: 0 })], TODAY).usualDay).toBe(0)
    expect(kindHabit([rule({ weekDay: 0 }), rule({ weekDay: 3 })], TODAY).usualDay).toBeNull()
  })

  it('reads the one in force before one to come or one that has ended', () => {
    const ended = rule({ startTime: '08:00', validUntil: '2026-11-30' })
    const toCome = rule({ startTime: '10:00', validFrom: '2026-12-09', weekDay: 1 })
    const now = rule({ startTime: '09:00', validUntil: '2026-12-08' })
    expect(kindHabit([ended, toCome, now], TODAY)).toMatchObject({ startTime: '09:00', usualDay: 4, count: 1 })
    expect(kindHabit([ended, toCome], TODAY)).toMatchObject({ startTime: '10:00', usualDay: 1, count: 1 })
    // Stopped: its hours still fit a new one; it has no usual day any more.
    expect(kindHabit([ended], TODAY)).toMatchObject({ startTime: '08:00', usualDay: null, latestDay: 4, count: 0 })
  })
})

describe('hoursOn', () => {
  // Thursday 4 June 2026 and Sunday 7 June 2026.
  const THURSDAY = '2026-06-04'
  const SUNDAY = '2026-06-07'

  it('is the hours of the repetition held that weekday on that day', () => {
    const rules = [
      rule({ weekDay: 4, startTime: '19:00', endTime: '20:45', validFrom: '2026-01-01' }),
      rule({ weekDay: 0, startTime: '10:00', endTime: '11:45', validFrom: '2026-01-01' }),
    ]
    expect(hoursOn(rules, THURSDAY)).toEqual({ startTime: '19:00', endTime: '20:45' })
    expect(hoursOn(rules, SUNDAY)).toEqual({ startTime: '10:00', endTime: '11:45' })
  })

  it('is the one in force on that day, not today’s', () => {
    const rules = [
      rule({ weekDay: 4, startTime: '18:30', endTime: '20:15', validFrom: '2025-09-01', validUntil: '2026-08-31' }),
      rule({ weekDay: 4, startTime: '19:00', endTime: '20:45', validFrom: '2026-09-01' }),
    ]
    expect(hoursOn(rules, THURSDAY)).toEqual({ startTime: '18:30', endTime: '20:15' })
  })

  // A meeting added on another weekday than its type's, or of a type that never came back: nobody knows its hours.
  it('is unknown when no repetition is on that weekday', () => {
    const rules = [rule({ weekDay: 4, startTime: '19:00', endTime: '20:45', validFrom: '2026-01-01' })]
    expect(hoursOn(rules, SUNDAY)).toBeNull()
    expect(hoursOn([], THURSDAY)).toBeNull()
  })

  // A congregation arriving in Unitae repeats its meetings from then on: those it held before had the same hours.
  it('is the closest repetition on that weekday when none was in force that day', () => {
    const rules = [
      rule({ weekDay: 4, startTime: '18:30', endTime: '20:15', validFrom: '2026-01-01', validUntil: '2026-03-31' }),
      rule({ weekDay: 4, startTime: '19:00', endTime: '20:45', validFrom: '2026-09-03', validUntil: '2026-12-31' }),
    ]
    // Before the first: the first.
    expect(hoursOn(rules, '2025-06-05')).toEqual({ startTime: '18:30', endTime: '20:15' })
    // Between them, nearer the first, then nearer the second.
    expect(hoursOn(rules, '2026-04-02')).toEqual({ startTime: '18:30', endTime: '20:15' })
    expect(hoursOn(rules, '2026-08-27')).toEqual({ startTime: '19:00', endTime: '20:45' })
    // After the last: the last.
    expect(hoursOn(rules, '2027-02-04')).toEqual({ startTime: '19:00', endTime: '20:45' })
  })

  it('counts a repetition’s first and last day in it', () => {
    const rules = [
      rule({ weekDay: 4, startTime: '18:30', endTime: '20:15', validFrom: '2025-09-04', validUntil: '2026-08-27' }),
      rule({ weekDay: 4, startTime: '19:00', endTime: '20:45', validFrom: '2026-09-03' }),
    ]
    expect(hoursOn(rules, '2026-08-27')).toEqual({ startTime: '18:30', endTime: '20:15' })
    expect(hoursOn(rules, '2026-09-03')).toEqual({ startTime: '19:00', endTime: '20:45' })
    // A Thursday before both: the first one's.
    expect(hoursOn(rules, '2025-08-28')).toEqual({ startTime: '18:30', endTime: '20:15' })
  })

  it('is the latest repetition’s when several hold that weekday', () => {
    const rules = [
      rule({ id: 901, weekDay: 4, startTime: '18:00', endTime: '19:45', validFrom: '2026-01-01' }),
      rule({ id: 902, weekDay: 4, startTime: '19:30', endTime: '21:15', validFrom: '2026-03-01' }),
    ]
    expect(hoursOn(rules, THURSDAY)).toEqual({ startTime: '19:30', endTime: '21:15' })
  })
})
