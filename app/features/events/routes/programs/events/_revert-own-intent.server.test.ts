import { describe, expect, it } from 'vitest'
import { revertTargetOf } from './_revert-own-intent.server'

describe('revertTargetOf', () => {
  it('reads the name, the day and hours, who it is for, or a question by its id, and nothing else', () => {
    expect(revertTargetOf('name')).toBe('name')
    expect(revertTargetOf('audience')).toBe('audience')
    expect(revertTargetOf('when')).toBe('when')
    expect(revertTargetOf('field-12')).toEqual({ fieldId: 12 })
    expect(revertTargetOf('field-0')).toBeNull()
    expect(revertTargetOf('startDate')).toBeNull()
    expect(revertTargetOf(null)).toBeNull()
  })
})
