import { describe, expect, it } from 'vitest'
import { kindDeletionLines } from './kind-deletion-lines'

const deletion = (overrides = {}) => ({
  counted: 0,
  coming: 8,
  prepared: 2,
  past: 124,
  repetitions: 3,
  scheduleTemplates: 1,
  told: 4,
  ...overrides,
})

describe('kindDeletionLines', () => {
  it('says what goes, what is lost, and how many are told', () => {
    expect(kindDeletionLines(deletion())).toEqual([
      '8 évènements à venir, dont 2 préparés, avec leurs plannings.',
      '124 évènements passés, avec leurs plannings : qui a fait quoi ces jours-là est perdu.',
      '3 récurrences s’arrêtent.',
      'Les modèles de planning qu’il est seul à utiliser disparaissent. Ceux qu’un autre type utilise restent.',
      '4 personnes sont prévenues par e-mail.',
    ])
  })

  it('says it simply of a type nothing uses', () => {
    const nothing = { coming: 0, prepared: 0, past: 0, repetitions: 0, scheduleTemplates: 0, told: 0 }
    expect(kindDeletionLines(deletion(nothing))).toEqual(['Aucun évènement n’est de ce type.'])
  })

  it('says it of one prepared event', () => {
    expect(kindDeletionLines(deletion({ coming: 1, prepared: 1 }))[0]).toBe(
      '1 évènement préparé à venir, avec ses plannings.',
    )
  })

  it('counts one of each', () => {
    const one = { coming: 1, prepared: 0, past: 1, repetitions: 1, scheduleTemplates: 0, told: 1 }
    expect(kindDeletionLines(deletion(one))).toEqual([
      '1 évènement à venir, avec ses plannings.',
      '1 évènement passé, avec ses plannings : qui a fait quoi ce jour-là est perdu.',
      '1 récurrence s’arrête.',
      '1 personne est prévenue par e-mail.',
    ])
  })
})
