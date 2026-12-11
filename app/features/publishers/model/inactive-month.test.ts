import { describe, expect, it } from 'vitest'
import { inactiveMonthRefusal, inactiveSinceDate, monthOfInactivity } from './inactive-month'

// Months are 0-indexed, as in PublisherActivity and wasInactiveDuring.
const DECEMBER_2026 = { year: 2026, month: 11 }
// Neither birth nor baptism recorded.
const UNKNOWN = { birthDate: null, baptismDate: null }

describe('inactiveMonthRefusal', () => {
  it('accepts the current month and any month before it', () => {
    expect(inactiveMonthRefusal(DECEMBER_2026, DECEMBER_2026, UNKNOWN)).toBeNull()
    expect(inactiveMonthRefusal({ year: 2019, month: 0 }, DECEMBER_2026, UNKNOWN)).toBeNull()
  })

  it('refuses a month still to come, across the turn of a year too', () => {
    expect(inactiveMonthRefusal({ year: 2027, month: 0 }, DECEMBER_2026, UNKNOWN)).toBe('future')
    expect(inactiveMonthRefusal({ year: 2026, month: 11 }, { year: 2026, month: 10 }, UNKNOWN)).toBe('future')
  })

  it('refuses a month before the person was born, and accepts the month of their birth', () => {
    // A birth date is stored as the day at midnight UTC, the way the publisher form saves it.
    const born = new Date('1990-06-15T00:00:00Z')

    expect(inactiveMonthRefusal({ year: 1990, month: 4 }, DECEMBER_2026, { birthDate: born, baptismDate: null })).toBe(
      'before-birth',
    )
    expect(inactiveMonthRefusal({ year: 1989, month: 11 }, DECEMBER_2026, { birthDate: born, baptismDate: null })).toBe(
      'before-birth',
    )
    expect(
      inactiveMonthRefusal({ year: 1990, month: 5 }, DECEMBER_2026, { birthDate: born, baptismDate: null }),
    ).toBeNull()
  })

  // Someone inactive cannot be baptized: the month of the baptism was an active one, and inactivity starts after it.
  it('refuses the month of the baptism and any before it, and accepts the month after', () => {
    const baptized = new Date('2018-12-05T00:00:00Z')

    expect(
      inactiveMonthRefusal({ year: 2018, month: 11 }, DECEMBER_2026, { birthDate: null, baptismDate: baptized }),
    ).toBe('not-after-baptism')
    expect(
      inactiveMonthRefusal({ year: 2017, month: 3 }, DECEMBER_2026, { birthDate: null, baptismDate: baptized }),
    ).toBe('not-after-baptism')
    expect(
      inactiveMonthRefusal({ year: 2019, month: 0 }, DECEMBER_2026, { birthDate: null, baptismDate: baptized }),
    ).toBeNull()
  })

  it('refuses a month that is not one', () => {
    expect(inactiveMonthRefusal({ year: 2026, month: 12 }, DECEMBER_2026, UNKNOWN)).toBe('invalid')
    expect(inactiveMonthRefusal({ year: 2026, month: -1 }, DECEMBER_2026, UNKNOWN)).toBe('invalid')
    expect(inactiveMonthRefusal({ year: 2026.5, month: 3 }, DECEMBER_2026, UNKNOWN)).toBe('invalid')
    // What a form field that is not a number gives.
    expect(inactiveMonthRefusal({ year: 2026, month: Number.NaN }, DECEMBER_2026, UNKNOWN)).toBe('invalid')
    expect(inactiveMonthRefusal({ year: Number.NaN, month: 3 }, DECEMBER_2026, UNKNOWN)).toBe('invalid')
  })
})

describe('inactiveSinceDate', () => {
  it('reads back as the month it was given, in every month of the year', () => {
    for (let month = 0; month < 12; month++) {
      expect(monthOfInactivity(inactiveSinceDate({ year: 2025, month }))).toEqual({ year: 2025, month })
    }
  })
})
