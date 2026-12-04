import { describe, expect, it } from 'vitest'

import { listWindow, moreWeeks, WINDOW_PARAMS } from './list-window'

// A Thursday.
const TODAY = '2027-03-11'
const read = (query: string) => listWindow(new URLSearchParams(query), TODAY)

describe('the events list window', () => {
  it('shows the next eight weeks by default, this one included, from today', () => {
    expect(read('')).toEqual({
      view: 'upcoming',
      weeks: 8,
      dates: null,
      period: { from: '2027-03-11', to: '2027-05-02' },
    })
  })

  it('reads « À préparer » over the same weeks as « À venir »', () => {
    expect(read('view=prepare')).toMatchObject({ view: 'prepare', period: { from: '2027-03-11', to: '2027-05-02' } })
  })

  it('reads « Passés » back from today, over eight weeks, this one included', () => {
    expect(read('view=past')).toMatchObject({ view: 'past', period: { from: '2027-01-18', to: '2027-03-11' } })
  })

  it('takes the old addresses to « À préparer »: the drafts, the assignments to review, the home page’s link', () => {
    expect(read('view=drafts').view).toBe('prepare')
    expect(read('view=review').view).toBe('prepare')
    expect(read('hasConflicts=true').view).toBe('prepare')
    expect(read('view=nonsense').view).toBe('upcoming')
    expect(read('view=past&hasConflicts=true').view).toBe('past')
  })

  it('counts this week from any day of it: a Sunday ends it, a Monday starts the next', () => {
    const sunday = (query: string) => listWindow(new URLSearchParams(query), '2027-03-14')
    const monday = (query: string) => listWindow(new URLSearchParams(query), '2027-03-15')

    expect(sunday('').period).toEqual({ from: '2027-03-14', to: '2027-05-02' })
    expect(sunday('view=past').period).toEqual({ from: '2027-01-18', to: '2027-03-14' })
    expect(monday('').period).toEqual({ from: '2027-03-15', to: '2027-05-09' })
    expect(monday('view=past').period).toEqual({ from: '2027-01-25', to: '2027-03-15' })
  })

  it('shows eight more weeks at a time, up to a year', () => {
    expect(read('weeks=16')).toMatchObject({ weeks: 16, period: { to: '2027-06-27' } })
    expect(read('view=past&weeks=16').period.from).toBe('2026-11-23')
    expect(read('weeks=12').weeks).toBe(16)
    expect(read('weeks=900').weeks).toBe(56)
    expect(read('weeks=0').weeks).toBe(8)
    expect(read('weeks=abc').weeks).toBe(8)
  })

  it('reads the dates filter in place of the weeks, whatever the view', () => {
    const dates = { from: '2026-12-01', to: '2027-01-31' }

    expect(read('from=2026-12-01&to=2027-01-31')).toEqual({ view: 'upcoming', weeks: 8, dates, period: dates })
    expect(read('view=past&from=2026-12-01&to=2027-01-31').period).toEqual(dates)
    // One end alone spans the weeks shown from it, or up to it; never ends before it starts, nor beyond a year.
    expect(read('from=2027-04-01').period).toEqual({ from: '2027-04-01', to: '2027-05-26' })
    expect(read('to=2027-04-30').period).toEqual({ from: '2027-03-06', to: '2027-04-30' })
    expect(read('from=2027-04-30&to=2027-04-01').period).toEqual({ from: '2027-04-30', to: '2027-04-30' })
    expect(read('from=2027-01-01&to=2028-06-30').period).toEqual({ from: '2027-01-01', to: '2027-12-31' })
    expect(read('from=nope&to=nope').dates).toBeNull()
    expect(read('from=2027-04-01&to=nope').period).toEqual({ from: '2027-04-01', to: '2027-05-26' })
    expect(read('from=2027-04-01&weeks=16').period).toEqual({ from: '2027-04-01', to: '2027-07-21' })
    // A year at most, from whichever end is given.
    expect(read('to=2028-03-31&weeks=56').period).toEqual({ from: '2027-04-02', to: '2028-03-31' })
  })

  it('names every parameter that changes what the page loads', () => {
    // The old address of « À préparer » among them: leaving it for « À venir » must read the list again.
    expect([...WINDOW_PARAMS].sort()).toEqual(['from', 'hasConflicts', 'to', 'view', 'weeks'])
  })

  it('asks for eight more weeks, until a year is shown', () => {
    expect(moreWeeks(8)).toBe(16)
    expect(moreWeeks(48)).toBe(56)
    expect(moreWeeks(56)).toBeNull()
  })
})
