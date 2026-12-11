import { describe, expect, it } from 'vitest'
import { keptWeeksOf } from './workbook.queries'
import { WEEK } from './workbook.test-fixture'

const kept = (weeks: unknown) => ({ congregationId: 1, issue: '2099-03', weeks })

describe('keptWeeksOf', () => {
  it('reads the weeks as they were kept', () => {
    expect(keptWeeksOf(kept([WEEK]))).toEqual([WEEK])
  })

  it('leaves out a week that no longer reads, and keeps the others of the issue', () => {
    const broken = { start: '2099-03-09', reading: 'LIVRE IMAGINAIRE 3', parts: [{ number: 1, kind: 'unknown' }] }
    expect(keptWeeksOf(kept([broken, WEEK]))).toEqual([WEEK])
  })

  it('serves no week from a stored value that is not a list', () => {
    expect(keptWeeksOf(kept({ start: WEEK.start }))).toEqual([])
    expect(keptWeeksOf(kept(null))).toEqual([])
  })
})
