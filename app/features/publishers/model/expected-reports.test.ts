import { describe, expect, it } from 'vitest'
import { reportsExpectedFrom, wasStudentIn } from './expected-reports'

const PARIS = 'Europe/Paris'
const createdAt = new Date('2026-03-10T10:00:00Z')

describe('reportsExpectedFrom', () => {
  it('starts with the month a publisher was added', () => {
    expect(reportsExpectedFrom({ createdAt, publisherSince: null }, PARIS)).toEqual({ month: 2, year: 2026 })
  })

  it('starts with the month a student became a publisher, on the congregation calendar', () => {
    // Already 1 September in Paris.
    const publisherSince = new Date('2026-08-31T22:30:00Z')
    expect(reportsExpectedFrom({ createdAt, publisherSince }, PARIS)).toEqual({ month: 8, year: 2026 })
    expect(reportsExpectedFrom({ createdAt, publisherSince }, 'America/New_York')).toEqual({ month: 7, year: 2026 })
  })
})

describe('wasStudentIn', () => {
  const former = { publisherSince: new Date('2026-09-15T10:00:00Z') }

  it.each([
    [{ month: 7, year: 2026 }, true],
    [{ month: 11, year: 2025 }, true],
    [{ month: 8, year: 2026 }, false],
    [{ month: 0, year: 2027 }, false],
  ])('reads %o of a former student', (month, expected) => {
    expect(wasStudentIn(month, former, PARIS)).toBe(expected)
  })

  it('says no for someone added as a publisher, even before they were added', () => {
    expect(wasStudentIn({ month: 0, year: 2020 }, { publisherSince: null }, PARIS)).toBe(false)
  })
})
