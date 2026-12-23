import { describe, expect, it } from 'vitest'
import { workbookSchema } from './workbook.schema'

// Invented themes only: no real workbook text enters the repository.
const part = {
  number: 1,
  section: 'treasures',
  title: 'Sujet imaginaire un',
  minutes: 10,
  kind: 'talk',
} as const

const week = {
  start: '2031-09-01',
  reading: 'LIVRE IMAGINAIRE 1-2',
  parts: [part],
}

const workbook = {
  issue: '2031-09',
  language: 'fr',
  weeks: [week],
}

function refused(value: unknown): boolean {
  return !workbookSchema.safeParse(value).success
}

describe('workbookSchema', () => {
  it('accepts a read workbook', () => {
    expect(workbookSchema.safeParse(workbook).success).toBe(true)
  })

  it('refuses an issue that is not YYYY-MM', () => {
    expect(refused({ ...workbook, issue: '2031-9' })).toBe(true)
    expect(refused({ ...workbook, issue: '31-09' })).toBe(true)
  })

  it('takes the editions the reader knows, and refuses any other', () => {
    expect(refused({ ...workbook, language: 'en' })).toBe(false)
    expect(refused({ ...workbook, language: 'pt-PT' })).toBe(false)
    expect(refused({ ...workbook, language: 'es' })).toBe(true)
  })

  it('accepts from 1 to 12 weeks, and no other count', () => {
    expect(refused({ ...workbook, weeks: [] })).toBe(true)
    const twelve = Array.from({ length: 12 }, (_, index) => ({ ...week, start: day(index * 7) }))
    expect(refused({ ...workbook, weeks: twelve })).toBe(false)
    expect(refused({ ...workbook, weeks: [...twelve, { ...week, start: day(84) }] })).toBe(true)
  })

  it('refuses a start that is not a Monday or not an existing day', () => {
    expect(refused({ ...workbook, weeks: [{ ...week, start: '2031-09-02' }] })).toBe(true)
    expect(refused({ ...workbook, weeks: [{ ...week, start: '2031-02-31' }] })).toBe(true)
    expect(refused({ ...workbook, weeks: [{ ...week, start: '01/09/2031' }] })).toBe(true)
  })

  it('refuses a reading over 120 characters', () => {
    expect(refused({ ...workbook, weeks: [{ ...week, reading: 'x'.repeat(121) }] })).toBe(true)
    expect(refused({ ...workbook, weeks: [{ ...week, reading: 'x'.repeat(120) }] })).toBe(false)
  })

  it('accepts 1 to 20 parts a week, and no other count', () => {
    expect(refused({ ...workbook, weeks: [{ ...week, parts: [] }] })).toBe(true)
    const twenty = Array.from({ length: 20 }, (_, index) => ({ ...part, number: index + 1 }))
    expect(refused({ ...workbook, weeks: [{ ...week, parts: twenty }] })).toBe(false)
    const twentyOne = [...twenty, { ...part, number: 21 }]
    expect(refused({ ...workbook, weeks: [{ ...week, parts: twentyOne }] })).toBe(true)
  })

  it('refuses a section or kind outside the workbook vocabulary', () => {
    expect(refused({ ...workbook, weeks: [{ ...week, parts: [{ ...part, section: 'songs' }] }] })).toBe(true)
    expect(refused({ ...workbook, weeks: [{ ...week, parts: [{ ...part, kind: 'lesson' }] }] })).toBe(true)
  })

  it('refuses a number outside 1 to 30, a title outside 1 to 200 characters, and minutes outside 1 to 120', () => {
    const withPart = (fields: object) => ({ ...workbook, weeks: [{ ...week, parts: [{ ...part, ...fields }] }] })
    expect(refused(withPart({ number: 0 }))).toBe(true)
    expect(refused(withPart({ number: 31 }))).toBe(true)
    expect(refused(withPart({ number: 1.5 }))).toBe(true)
    expect(refused(withPart({ title: '' }))).toBe(true)
    expect(refused(withPart({ title: 'x'.repeat(201) }))).toBe(true)
    expect(refused(withPart({ minutes: 0 }))).toBe(true)
    expect(refused(withPart({ minutes: 121 }))).toBe(true)
    expect(refused(withPart({ minutes: 120 }))).toBe(false)
  })
})

describe('workbookSchema, the tightened checks', () => {
  it('refuses an issue whose month does not exist', () => {
    expect(refused({ ...workbook, issue: '2031-13' })).toBe(true)
    expect(refused({ ...workbook, issue: '2031-00' })).toBe(true)
  })

  it('refuses two parts with the same number in one week', () => {
    expect(refused({ ...workbook, weeks: [{ ...week, parts: [part, { ...part, title: 'Autre' }] }] })).toBe(true)
  })

  it('refuses two weeks starting on the same day', () => {
    expect(refused({ ...workbook, weeks: [week, { ...week, reading: 'AUTRE' }] })).toBe(true)
  })

  it('takes the weeks it could not read, as dates, and none when they are left out', () => {
    expect(workbookSchema.parse({ ...workbook, unreadWeeks: ['2031-09-08', '2031-09-15'] }).unreadWeeks).toEqual([
      '2031-09-08',
      '2031-09-15',
    ])
    expect(workbookSchema.parse(workbook).unreadWeeks).toEqual([])
  })

  it('refuses unread weeks that are not dates, repeated, or too many to be a workbook', () => {
    expect(refused({ ...workbook, unreadWeeks: ['8 septembre'] })).toBe(true)
    expect(refused({ ...workbook, unreadWeeks: ['2031-09-08', '2031-09-08'] })).toBe(true)
    expect(refused({ ...workbook, unreadWeeks: Array.from({ length: 61 }, (_, i) => day(i * 7)) })).toBe(true)
  })

  it('refuses a section or a kind the workbook does not know', () => {
    expect(refused({ ...workbook, weeks: [{ ...week, parts: [{ ...part, section: 'autre' }] }] })).toBe(true)
    expect(refused({ ...workbook, weeks: [{ ...week, parts: [{ ...part, kind: 'autre' }] }] })).toBe(true)
  })
})

/** The Monday of 2031-09-01 plus `offset` days, as `YYYY-MM-DD`. */
function day(offset: number): string {
  const date = new Date(Date.UTC(2031, 8, 1 + offset))
  return date.toISOString().slice(0, 10)
}
