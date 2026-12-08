import { describe, expect, it } from 'vitest'
import { refusedField } from './choice-refusal'

describe('refusedField', () => {
  it('shows nothing when nothing was refused', () => {
    expect(refusedField(undefined, { typeMissing: true, scheduleMissing: true })).toBeNull()
  })

  it('shows the refusal on the type while the type is missing', () => {
    expect(refusedField('Choisissez un type', { typeMissing: true, scheduleMissing: true })).toBe('kind')
  })

  it('shows it on the schedule once the type is chosen and the schedule is still missing', () => {
    expect(refusedField('Choisissez un planning', { typeMissing: false, scheduleMissing: true })).toBe('schedule')
  })

  it('shows a refusal with nothing missing on the type, so it is never shown nowhere', () => {
    expect(refusedField('Texte trop long', { typeMissing: false, scheduleMissing: false })).toBe('kind')
  })
})
