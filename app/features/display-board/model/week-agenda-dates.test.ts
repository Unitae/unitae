import { describe, expect, it } from 'vitest'
import { weekdayHeading, weekdayLabel } from './week-agenda-dates'

describe('weekday names', () => {
  it('keeps the locale’s own name in a sentence', () => {
    expect(weekdayLabel(1, 'fr')).toBe('lundi')
  })

  it('starts a row label with a capital, as sentence case does, in every locale', () => {
    expect(weekdayHeading(1, 'fr')).toBe('Lundi')
    expect(weekdayHeading(0, 'fr')).toBe('Dimanche')
    expect(weekdayHeading(3, 'en')).toBe('Wednesday')
  })
})
