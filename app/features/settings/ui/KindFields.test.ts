import { describe, expect, it } from 'vitest'
import { listRefusalOf } from './KindFields'

// A type's questions in its panel (D15, D59, D60): a refusal shows where its request came from. The question dialog
// shows its own; once it is cancelled, the list does not take it over.

describe('listRefusalOf', () => {
  it('shows in the list a refusal of a move or a removal only', () => {
    expect(listRefusalOf('Refusé', 'list', false)).toBe('Refusé')
    expect(listRefusalOf('Refusé', 'dialog', false)).toBeUndefined()
    expect(listRefusalOf('Refusé', 'dialog', true)).toBeUndefined()
    expect(listRefusalOf(undefined, 'list', false)).toBeUndefined()
  })
})
