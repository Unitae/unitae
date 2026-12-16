import { describe, expect, it } from 'vitest'
import { reminderEvening } from './reminder-evening'

const PARIS = 'Europe/Paris'

describe('reminderEvening', () => {
  it('is not yet the evening before 18:00 in the congregation’s zone', () => {
    // 17:59 in Paris (winter, UTC+1).
    expect(reminderEvening(new Date('2026-12-16T16:59:00Z'), PARIS)).toBeNull()
  })

  it('is the evening from 18:00 to midnight, reminding of the next day', () => {
    for (const at of ['2026-12-16T17:00:00Z', '2026-12-16T22:59:00Z']) {
      expect(reminderEvening(new Date(at), PARIS)).toEqual({
        today: '2026-12-16',
        tomorrow: '2026-12-17',
        todayStarts: new Date('2026-12-15T23:00:00Z'),
      })
    }
  })

  it('reads the hour in a zone half an hour off', () => {
    // 12:30 UTC is 18:00 in Kolkata (UTC+5:30); 12:29 is not yet.
    expect(reminderEvening(new Date('2026-12-16T12:29:00Z'), 'Asia/Kolkata')).toBeNull()
    expect(reminderEvening(new Date('2026-12-16T12:30:00Z'), 'Asia/Kolkata')?.tomorrow).toBe('2026-12-17')
  })

  // The clocks go forward in Paris on 28 March 2027: the evening before is still 18:00 local, now UTC+1.
  it('keeps 18:00 local on the eve of a change of time', () => {
    expect(reminderEvening(new Date('2027-03-27T16:59:00Z'), PARIS)).toBeNull()
    expect(reminderEvening(new Date('2027-03-27T17:00:00Z'), PARIS)?.tomorrow).toBe('2027-03-28')
  })
})
