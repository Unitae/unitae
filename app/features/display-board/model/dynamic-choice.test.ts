import { describe, expect, it } from 'vitest'
import { autoPicked } from './dynamic-choice'

describe('autoPicked', () => {
  const schedules = [
    { id: 4, name: 'Nettoyage' },
    { id: 9, name: 'Sonorisation' },
  ]

  it('takes the only option without asking', () => {
    expect(autoPicked([{ id: 7, name: 'Services' }], null)).toEqual({ id: 7, name: 'Services' })
  })

  it('takes nothing when several options are offered and none is chosen', () => {
    expect(autoPicked(schedules, null)).toBeNull()
  })

  it('takes the chosen option when it is still offered', () => {
    expect(autoPicked(schedules, 9)).toEqual({ id: 9, name: 'Sonorisation' })
  })

  it('takes nothing when the chosen option is no longer offered', () => {
    expect(autoPicked(schedules, 12)).toBeNull()
  })

  it('takes nothing from an empty list', () => {
    expect(autoPicked([], null)).toBeNull()
  })
})
