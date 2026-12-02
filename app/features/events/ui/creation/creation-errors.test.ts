import { parseWithZod } from '@conform-to/zod/v4'
import { describe, expect, it } from 'vitest'
import { programmeCreationSchema } from '~/features/events/schemas/program-new.schema'
import { standingRefusal } from './creation-errors'

// What the action answers, as Conform really gives it back: a field sent blank is not in it at all.
function refused(sent: Record<string, string>, fieldErrors?: Record<string, string[]>, existingId?: number) {
  const form = new FormData()
  for (const [name, value] of Object.entries(sent)) form.set(name, value)
  const submission = parseWithZod(form, { schema: programmeCreationSchema('2099-01-01') })
  return { result: submission.reply(fieldErrors == null ? {} : { fieldErrors }), existingId }
}

const single = { mode: 'single', templateId: '3', day: '2099-03-04' }
const taken = refused(single, { day: ['Déjà'] }, 77)
const errorsOf = (...args: Parameters<typeof standingRefusal>) => Object.keys(standingRefusal(...args).errors)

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
    const hours = refused(single, { endTime: ['Après le début.'] })
    expect(errorsOf(hours, { choice: 3, day: '2099-03-05' })).toEqual(['endTime'])
    expect(errorsOf(hours, { choice: 4, day: '2099-03-04' })).toEqual([])
  })

  it('asks for a day left blank, until one is picked', () => {
    const blank = refused({ ...single, day: '' })
    expect(errorsOf(blank, { choice: 3, day: '' })).toEqual(['day'])
    expect(errorsOf(blank, { choice: 3, day: '2099-03-04' })).toEqual([])
  })

  it('keeps « Autre évènement »’s while it is picked', () => {
    const named = refused({ mode: 'freeform', span: 'days', name: '', day: '2099-03-04' })
    expect(errorsOf(named, { choice: 'freeform', day: '2099-03-04' })).toEqual(['name'])
    expect(errorsOf(named, { choice: 3, day: '2099-03-04' })).toEqual([])
  })

  // The kind picked went from the list while the page was open: nothing was sent for it.
  it('always asks for a kind when none was sent', () => {
    const { templateId: _none, ...without } = single
    expect(errorsOf(refused(without), { choice: 3, day: '2099-03-04' })).toEqual(['templateId'])
  })

  it('always shows the whole form’s, whatever is picked', () => {
    const form = new FormData()
    for (const [name, value] of Object.entries(single)) form.set(name, value)
    const submission = parseWithZod(form, { schema: programmeCreationSchema('2099-01-01') })
    const gone = { result: submission.reply({ formErrors: ['Rechargez la page.'] }) }
    expect(standingRefusal(gone, { choice: 4, day: '' }).errors).toEqual({ '': ['Rechargez la page.'] })
  })

  it('has none before anything is sent', () => {
    expect(standingRefusal(undefined, { choice: 3, day: '' })).toEqual({ errors: {}, existingId: undefined })
  })
})
