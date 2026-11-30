import { describe, expect, it } from 'vitest'
import { ASSIGNEE_TEXT_MAX, cleanAssigneeText } from './assignee-text'

describe('cleanAssigneeText', () => {
  it('strips invisible characters and trims, keeping the text as written', () => {
    expect(cleanAssigneeText('  Assemblée\u200B de Vénissieux  ')).toBe('Assemblée de Vénissieux')
  })

  it('is null for a blank, an invisible-only or a non-text value', () => {
    for (const value of ['', '   ', '\u200B\uFEFF', null, undefined, 42, {}]) {
      expect(cleanAssigneeText(value)).toBeNull()
    }
  })

  it('never cuts: the length is the writer’s to judge', () => {
    expect(cleanAssigneeText('x'.repeat(ASSIGNEE_TEXT_MAX + 5))).toHaveLength(ASSIGNEE_TEXT_MAX + 5)
  })
})
