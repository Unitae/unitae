import { describe, expect, it } from 'vitest'
import { repetitionEndSchema } from './repetition-end.schema'

const read = (value: object) => {
  const parsed = repetitionEndSchema.safeParse(value)
  return parsed.success ? parsed.data : parsed.error.issues.map(issue => issue.path.join('.'))
}

describe('repetitionEndSchema', () => {
  it('reads a last day, or none at all when asked for', () => {
    expect(read({ lastDay: '2026-12-08' })).toEqual({ lastDay: '2026-12-08' })
    expect(read({ lastDay: '2026-12-08', endless: 'on' })).toEqual({ lastDay: null })
    expect(read({ endless: 'on' })).toEqual({ lastDay: null })
  })

  // A blank date must never read as « Sans fin »: it would bring every week back.
  it('refuses a missing or wrong day', () => {
    expect(read({})).toEqual(['lastDay'])
    expect(read({ lastDay: '' })).toEqual(['lastDay'])
    expect(read({ lastDay: '2026-02-30' })).toEqual(['lastDay'])
  })
})
