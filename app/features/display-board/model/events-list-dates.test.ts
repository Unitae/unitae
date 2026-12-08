import { describe, expect, it } from 'vitest'
import { listDatesOf } from './events-list-dates'

// Noon UTC is the same calendar day in every zone from UTC-11 to UTC+11, so these instants name the days written.
const TZ = 'Pacific/Noumea'
const day = (iso: string) => new Date(`${iso}T12:00:00Z`)
const THIN_SPACES = /[   ]/

describe('listDatesOf', () => {
  it('names a run of days in the same month once, with its month and year at the end', () => {
    expect(listDatesOf(day('2026-12-12'), day('2026-12-13'), TZ, 'fr')).toBe('samedi 12 – dimanche 13 décembre 2026')
    expect(listDatesOf(day('2026-12-12'), day('2026-12-13'), TZ, 'en')).toBe(
      'Saturday, December 12 – Sunday, December 13, 2026',
    )
    expect(listDatesOf(day('2026-12-12'), day('2026-12-13'), TZ, 'pt-PT')).toBe(
      'sábado, 12 de dezembro – domingo, 13 de dezembro de 2026',
    )
  })

  it('names both ends in full, month included, for a run that crosses two months of one year', () => {
    expect(listDatesOf(day('2027-01-31'), day('2027-02-01'), TZ, 'fr')).toBe(
      'dimanche 31 janvier – lundi 1er février 2027',
    )
    expect(listDatesOf(day('2027-01-31'), day('2027-02-01'), TZ, 'en')).toBe(
      'Sunday, January 31 – Monday, February 1, 2027',
    )
    expect(listDatesOf(day('2027-01-31'), day('2027-02-01'), TZ, 'pt-PT')).toBe(
      'domingo, 31 de janeiro – segunda-feira, 1 de fevereiro de 2027',
    )
  })

  it('names both ends in full, year included, for a run that crosses the new year', () => {
    expect(listDatesOf(day('2026-12-30'), day('2027-01-01'), TZ, 'fr')).toBe(
      'mercredi 30 décembre 2026 – vendredi 1er janvier 2027',
    )
    expect(listDatesOf(day('2026-12-30'), day('2027-01-01'), TZ, 'en')).toBe(
      'Wednesday, December 30, 2026 – Friday, January 1, 2027',
    )
    expect(listDatesOf(day('2026-12-30'), day('2027-01-01'), TZ, 'pt-PT')).toBe(
      'quarta-feira, 30 de dezembro de 2026 – sexta-feira, 1 de janeiro de 2027',
    )
  })

  it('names one day alone, in full', () => {
    expect(listDatesOf(day('2026-12-12'), day('2026-12-12'), TZ, 'fr')).toBe('samedi 12 décembre 2026')
    expect(listDatesOf(day('2026-12-12'), day('2026-12-12'), TZ, 'en')).toBe('Saturday, December 12, 2026')
    expect(listDatesOf(day('2026-12-12'), day('2026-12-12'), TZ, 'pt-PT')).toBe('sábado, 12 de dezembro de 2026')
  })

  it('writes the first of the month as « 1er » in French, on either end of a run and alone', () => {
    expect(listDatesOf(day('2027-02-01'), day('2027-02-01'), TZ, 'fr')).toBe('lundi 1er février 2027')
    expect(listDatesOf(day('2027-02-01'), day('2027-02-02'), TZ, 'fr')).toBe('lundi 1er – mardi 2 février 2027')
  })

  it('leaves the first of the month as a plain day in English and Portuguese', () => {
    expect(listDatesOf(day('2027-02-01'), day('2027-02-01'), TZ, 'en')).toBe('Monday, February 1, 2027')
    expect(listDatesOf(day('2027-02-01'), day('2027-02-01'), TZ, 'pt-PT')).toBe('segunda-feira, 1 de fevereiro de 2027')
  })

  it('uses plain spaces around the dash, whatever the thin spaces the locale data carries', () => {
    expect(listDatesOf(day('2026-12-12'), day('2026-12-13'), TZ, 'fr')).not.toMatch(THIN_SPACES)
  })
})
