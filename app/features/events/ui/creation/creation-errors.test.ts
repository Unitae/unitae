import { describe, expect, it } from 'vitest'
import { standingRefusal } from './creation-errors'

const refused = (sent: Record<string, unknown>, error: Record<string, string[]>, existingId?: number) => ({
  result: { initialValue: sent, error },
  existingId,
})

const taken = refused({ mode: 'single', templateId: '3', day: '2099-03-04' }, { day: ['Déjà'] }, 77)

describe('standingRefusal', () => {
  it('keeps a refusal while what it refused is still picked', () => {
    expect(standingRefusal(taken, { choice: 3, day: '2099-03-04' })).toEqual({
      errors: { day: ['Déjà'] },
      existingId: 77,
    })
  })

  // « Ce type a déjà un évènement ce jour-là » and its link say nothing of another kind, nor of another day.
  it.each([
    ['another kind', { choice: 4, day: '2099-03-04' }],
    ['« Autre évènement »', { choice: 'freeform' as const, day: '2099-03-04' }],
    ['another day', { choice: 3, day: '2099-03-05' }],
  ])('drops the day’s once %s is picked', (_label, picked) => {
    expect(standingRefusal(taken, picked)).toEqual({ errors: {}, existingId: undefined })
  })

  it('keeps the hours’ when only the day changes, and drops them with the kind', () => {
    const hours = refused({ mode: 'single', templateId: '3', day: '2099-03-04' }, { endTime: ['Après le début.'] })
    expect(standingRefusal(hours, { choice: 3, day: '2099-03-05' }).errors).toEqual({ endTime: ['Après le début.'] })
    expect(standingRefusal(hours, { choice: 4, day: '2099-03-04' }).errors).toEqual({})
  })

  it('keeps « Autre évènement »’s while it is picked', () => {
    const named = refused({ mode: 'freeform', day: '2099-03-04' }, { name: ['Donnez-lui un nom.'] })
    expect(standingRefusal(named, { choice: 'freeform', day: '2099-03-04' }).errors).toEqual({
      name: ['Donnez-lui un nom.'],
    })
    expect(standingRefusal(named, { choice: 3, day: '2099-03-04' }).errors).toEqual({})
  })

  it('always shows the whole form’s, whatever is picked', () => {
    const gone = refused({ mode: 'single', templateId: '3', day: '2099-03-04' }, { '': ['Rechargez la page.'] })
    expect(standingRefusal(gone, { choice: 4, day: '' }).errors).toEqual({ '': ['Rechargez la page.'] })
  })

  it('has none before anything is sent', () => {
    expect(standingRefusal(undefined, { choice: 3, day: '' })).toEqual({ errors: {}, existingId: undefined })
  })
})
