import { describe, expect, it } from 'vitest'
import { calendarDayOf, DYNAMIC_PDF_BUILD_ID, type DynamicPdfInputs, dynamicPdfEtag } from './dynamic-pdf-etag.server'

const BUILD_ID_SHAPE = /^[0-9a-f]{16}$/

const BASE: DynamicPdfInputs = {
  congregationId: 10,
  readerId: 1,
  locale: 'fr',
  demo: false,
  title: 'Programme',
  congregationName: 'Assemblée de Lyon',
  timezone: 'Europe/Paris',
  day: '2026-10-15',
  appearance: { typeface: 'serif', accent: 'blue' },
  data: { type: 'programme', events: [{ id: 3, startDate: '2026-10-18T08:00:00.000Z' }] },
}

const tagOf = (overrides: Partial<DynamicPdfInputs>) => dynamicPdfEtag({ ...BASE, ...overrides })

describe('dynamicPdfEtag', () => {
  it('gives the same tag for the same inputs', () => {
    expect(tagOf({})).toBe(tagOf({ ...BASE }))
  })

  it('changes with any field the sheet is made of', () => {
    const changed: Partial<DynamicPdfInputs>[] = [
      { title: 'Autre' },
      { congregationName: 'Autre assemblée' },
      { appearance: { typeface: 'sans', accent: 'blue' } },
      { data: { type: 'programme', events: [{ id: 4, startDate: '2026-10-18T08:00:00.000Z' }] } },
      { data: { type: 'programme', events: [] } },
    ]
    for (const overrides of changed) expect(tagOf(overrides)).not.toBe(tagOf({}))
  })

  it('changes when the build of the code changes, and not otherwise', () => {
    expect(dynamicPdfEtag(BASE, 'build-a')).not.toBe(dynamicPdfEtag(BASE, 'build-b'))
    expect(dynamicPdfEtag(BASE, 'build-a')).toBe(dynamicPdfEtag(BASE, 'build-a'))
    expect(tagOf({})).toBe(dynamicPdfEtag(BASE, DYNAMIC_PDF_BUILD_ID))
  })

  it('takes its build id from the code, the same for every load in this build', () => {
    expect(DYNAMIC_PDF_BUILD_ID).toMatch(BUILD_ID_SHAPE)
  })

  it('differs between readers, whose sections differ, and between languages', () => {
    expect(tagOf({ readerId: 2 })).not.toBe(tagOf({}))
    expect(tagOf({ locale: 'en' })).not.toBe(tagOf({}))
  })

  it('differs when the printed day changes, for the date and the programme window', () => {
    expect(tagOf({ day: '2026-10-16' })).not.toBe(tagOf({}))
  })

  it('differs between the demo mark and none, and between congregations', () => {
    expect(tagOf({ demo: true })).not.toBe(tagOf({}))
    expect(tagOf({ congregationId: 11 })).not.toBe(tagOf({}))
  })
})

describe('calendarDayOf', () => {
  it('reads the day in the congregation’s timezone, not in UTC', () => {
    // 23:30 UTC on the 15th is already the 16th in Nouméa (UTC+11).
    expect(calendarDayOf(new Date('2026-10-15T23:30:00Z'), 'Pacific/Noumea')).toBe('2026-10-16')
    expect(calendarDayOf(new Date('2026-10-15T23:30:00Z'), 'UTC')).toBe('2026-10-15')
  })
})
