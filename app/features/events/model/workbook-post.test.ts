import { describe, expect, it } from 'vitest'
import type { WorkbookWeek } from './workbook.type'
import type { WorkbookRead } from './workbook-parse'
import { workbookPostOf } from './workbook-post'

// Invented themes only: no real workbook text enters the repository. 2031-09-01 is a Monday; 2031-09-03 is not.
const part = { number: 1, section: 'treasures', title: 'Sujet imaginaire', minutes: 10, kind: 'talk' } as const
const week = (start: string): WorkbookWeek => ({ start, reading: 'LIVRE IMAGINAIRE 1-2', parts: [part] })

function readOf(weeks: WorkbookWeek[], skipped: { start: string; problem: 'numbering' | 'not-monday' }[] = []) {
  return {
    ok: true,
    workbook: { issue: '2031-09', language: 'fr', weeks },
    skipped,
  } as Extract<WorkbookRead, { ok: true }>
}

describe('workbookPostOf', () => {
  it('posts the weeks read, and the Mondays it could not read as unread weeks', () => {
    const post = workbookPostOf(readOf([week('2031-09-01')], [{ start: '2031-09-08', problem: 'numbering' }]))
    expect(post.body).toEqual({
      issue: '2031-09',
      language: 'fr',
      weeks: [week('2031-09-01')],
      unreadWeeks: ['2031-09-08'],
    })
    expect(post.skipped).toEqual([{ start: '2031-09-08', problem: 'numbering' }])
  })

  it('does not post a skipped day that is no Monday as unread: it is no meeting week', () => {
    const post = workbookPostOf(readOf([week('2031-09-01')], [{ start: '2031-09-03', problem: 'not-monday' }]))
    expect(post.body.unreadWeeks).toEqual([])
    expect(post.skipped).toEqual([{ start: '2031-09-03', problem: 'not-monday' }])
  })

  it('moves a week the schema refuses to the skipped weeks, and posts the rest', () => {
    const twoParts = { ...week('2031-09-15'), parts: [part, { ...part, title: 'Autre' }] }
    const post = workbookPostOf(readOf([week('2031-09-01'), twoParts]))
    expect(post.body.weeks).toEqual([week('2031-09-01')])
    expect(post.body.unreadWeeks).toEqual(['2031-09-15'])
    expect(post.skipped).toEqual([{ start: '2031-09-15', problem: 'refused' }])
  })
})
