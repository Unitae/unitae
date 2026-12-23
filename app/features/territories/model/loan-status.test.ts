import { describe, expect, it } from 'vitest'

import { loanStatus } from './loan-status'

// A loan's due day is written at the server's midnight and read in the congregation's zone, as the reminder reads it.
const PARIS = 'Europe/Paris'
const due = (day: string) => new Date(`${day}T00:00:00Z`)
const at = (instant: string) => new Date(instant)

describe('loanStatus', () => {
  it('is due soon from a week before its due day, the morning its reminder comes', () => {
    expect(loanStatus(due('2026-12-31'), at('2026-12-24T09:00:00+01:00'), PARIS)).toBe('due-soon')
    expect(loanStatus(due('2026-12-25'), at('2026-12-24T09:00:00+01:00'), PARIS)).toBe('due-soon')
  })

  it('is on time eight days before its due day', () => {
    expect(loanStatus(due('2027-01-01'), at('2026-12-24T23:30:00+01:00'), PARIS)).toBe('on-time')
  })

  it('is overdue from its due day on', () => {
    expect(loanStatus(due('2026-12-24'), at('2026-12-24T00:30:00+01:00'), PARIS)).toBe('overdue')
    expect(loanStatus(due('2026-12-20'), at('2026-12-24T12:00:00+01:00'), PARIS)).toBe('overdue')
  })

  it('counts the days in the congregation’s zone, not the server’s', () => {
    // 23:30 in Paris on the 23rd is already the 24th in UTC: the loan due on the 31st is still eight days away.
    expect(loanStatus(due('2026-12-31'), at('2026-12-23T23:30:00+01:00'), PARIS)).toBe('on-time')
  })
})
