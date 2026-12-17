import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatAbsoluteDate, formatRelativeDay, formatRelativeTime, upperFirst } from './relative-time'

// The reader's language, as the locale middleware sets it for the request.
vi.mock('~/i18n/paraglide/runtime', () => ({ getLocale: () => 'en' }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2025, 3, 15, 12, 0, 0)) // 15 April 2025, noon
})

afterEach(() => {
  vi.useRealTimers()
})

describe('formatRelativeTime', () => {
  it('returns "now" for dates within a minute', () => {
    const date = new Date(2025, 3, 15, 11, 59, 30) // 30 seconds ago
    const result = formatRelativeTime(date, 'en')
    expect(result).toContain('now')
  })

  it('returns minutes for dates within an hour', () => {
    const date = new Date(2025, 3, 15, 11, 45, 0) // 15 minutes ago
    const result = formatRelativeTime(date, 'en')
    expect(result).toContain('15')
    expect(result).toContain('minute')
  })

  it('returns hours for dates within a day', () => {
    const date = new Date(2025, 3, 15, 9, 0, 0) // 3 hours ago
    const result = formatRelativeTime(date, 'en')
    expect(result).toContain('3')
    expect(result).toContain('hour')
  })

  it('returns days for dates within a week', () => {
    const date = new Date(2025, 3, 12, 12, 0, 0) // 3 days ago
    const result = formatRelativeTime(date, 'en')
    expect(result).toContain('3')
    expect(result).toContain('day')
  })

  it('returns weeks for dates within a month', () => {
    const date = new Date(2025, 3, 1, 12, 0, 0) // 2 weeks ago
    const result = formatRelativeTime(date, 'en')
    expect(result).toContain('2')
    expect(result).toContain('week')
  })

  it('falls back to absolute date for dates over a year', () => {
    const date = new Date(2023, 3, 15, 12, 0, 0) // 2 years ago
    const result = formatRelativeTime(date, 'en')
    expect(result).toContain('2023')
  })

  it('handles future dates', () => {
    const date = new Date(2025, 3, 18, 12, 0, 0) // 3 days from now
    const result = formatRelativeTime(date, 'en')
    expect(result).toContain('3')
    expect(result).toContain('day')
  })

  it('handles string input', () => {
    const result = formatRelativeTime('2025-04-12T12:00:00Z', 'en')
    expect(result).toContain('day')
  })
})

describe('formatAbsoluteDate', () => {
  it('formats a Date object', () => {
    const date = new Date(2025, 3, 15)
    const result = formatAbsoluteDate(date, 'en')
    expect(result).toContain('April')
    expect(result).toContain('15')
    expect(result).toContain('2025')
  })

  it('formats a string date', () => {
    const result = formatAbsoluteDate('2025-04-15', 'en')
    expect(result).toContain('2025')
  })
})

// An English reader once saw « hier » and « dans 6 jours » on their home page: the helpers fell back to French when
// a caller passed no language, and most callers (the dashboard's dates among them) pass none.
describe('without a language', () => {
  it('writes the relative date in the reader’s language', () => {
    expect(formatRelativeTime(new Date(2025, 3, 14, 12, 0, 0))).toBe('yesterday')
  })

  it('writes the absolute date in the reader’s language', () => {
    expect(formatAbsoluteDate(new Date(2025, 3, 14, 12, 0, 0))).toBe('April 14, 2025')
  })
})

describe('formatRelativeDay', () => {
  // 00:30 on 17 December in Paris, still the 16th in UTC: the day is counted in the zone.
  const NOW = new Date('2026-12-16T23:30:00Z')
  const say = (day: string, locale = 'en', timeZone = 'Europe/Paris') => formatRelativeDay(day, timeZone, locale, NOW)

  it('says a day near today from today, in the zone', () => {
    expect(say('2026-12-17')).toBe('today')
    expect(say('2026-12-18')).toBe('tomorrow')
    expect(say('2026-12-16')).toBe('yesterday')
    expect(say('2026-12-20')).toBe('in 3 days')
    expect(say('2026-12-23', 'fr')).toBe('dans 6 jours')
    expect(say('2026-12-17', 'en', 'UTC')).toBe('tomorrow')
  })

  it('says a week away from today, and gives the date of a day further', () => {
    expect(say('2026-12-24')).toBe('in 7 days')
    expect(say('2026-12-25')).toBe('Friday, Dec 25')
    expect(say('2026-12-09', 'fr')).toBe('mercredi 9 déc.')
  })

  it('refuses what is not a calendar day', () => {
    expect(() => say('2026-13-40')).toThrow(RangeError)
  })

  it('opens a title with a capital', () => {
    expect(upperFirst(say('2026-12-17', 'fr'), 'fr')).toBe('Aujourd’hui')
  })
})
