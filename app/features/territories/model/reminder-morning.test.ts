import { describe, expect, it } from 'vitest'
import { reminderMorning } from './reminder-morning'

const PARIS = 'Europe/Paris'

describe('reminderMorning', () => {
  it('is not yet the morning before 09:00 in the congregation’s zone', () => {
    // 08:59 in Paris (winter, UTC+1).
    expect(reminderMorning(new Date('2026-12-16T07:59:00Z'), PARIS)).toBeNull()
  })

  it('is the day from 09:00 to midnight, reminding of what is due within a week', () => {
    for (const at of ['2026-12-16T08:00:00Z', '2026-12-16T22:59:00Z']) {
      expect(reminderMorning(new Date(at), PARIS)).toEqual({ today: '2026-12-16', until: '2026-12-23' })
    }
  })

  it('reads 09:00 in a zone behind UTC', () => {
    // 09:00 in Montreal (winter, UTC−5) is 14:00 UTC.
    expect(reminderMorning(new Date('2026-12-16T13:59:00Z'), 'America/Montreal')).toBeNull()
    expect(reminderMorning(new Date('2026-12-16T14:00:00Z'), 'America/Montreal')?.today).toBe('2026-12-16')
  })

  // Counted in calendar days, not hours: a week that holds the change of time still ends on the same weekday.
  it('counts a week in days across a change of time', () => {
    expect(reminderMorning(new Date('2027-03-21T22:30:00Z'), PARIS)?.until).toBe('2027-03-28')
  })

  // The clocks go forward in Paris on 28 March 2027: 09:00 local is then UTC+2.
  it('keeps 09:00 local on the day of a change of time', () => {
    expect(reminderMorning(new Date('2027-03-28T06:59:00Z'), PARIS)).toBeNull()
    expect(reminderMorning(new Date('2027-03-28T07:00:00Z'), PARIS)?.until).toBe('2027-04-04')
  })
})
