import { describe, expect, it } from 'vitest'
import { programmeCreationSchema } from './program-new.schema'

const schema = programmeCreationSchema('2026-11-10')

function issues(input: Record<string, unknown>): Record<string, string> {
  const result = schema.safeParse(input)
  if (result.success) return {}
  return Object.fromEntries(result.error.issues.map(issue => [issue.path.join('.'), issue.message]))
}

describe('programmeCreationSchema', () => {
  it('refuses a day that is not one, or that has passed', () => {
    expect(Object.keys(issues({ mode: 'single', templateId: '272', day: '2026-02-30' }))).toEqual(['day'])
    expect(Object.keys(issues({ mode: 'single', templateId: '272', day: '2026-11-09' }))).toEqual(['day'])
    expect(issues({ mode: 'single', templateId: '272', day: '2026-11-10' })).toEqual({})
  })

  // « Créer un nouvel évènement » gives any kind its own hours or last day; the route tells a cleared one from one not
  // sent.
  it('reads a kind’s hours and last day, blank ones as unset, and refuses a last day that is not a day', () => {
    expect(
      schema.parse({
        mode: 'single',
        templateId: '272',
        day: '2027-01-16',
        startTime: '18:00',
        endTime: '',
        lastDay: '',
      }),
    ).toMatchObject({ startTime: '18:00', endTime: undefined, lastDay: undefined })
    expect(Object.keys(issues({ mode: 'single', templateId: '272', day: '2027-01-16', lastDay: 'hier' }))).toEqual([
      'lastDay',
    ])
  })

  it('wants a name and an end after the start for another event', () => {
    expect(
      Object.keys(issues({ mode: 'freeform', name: '  ', day: '2027-01-16', startTime: '09:00', endTime: '12:00' })),
    ).toEqual(['name'])
    expect(
      Object.keys(
        issues({ mode: 'freeform', name: 'Nettoyage', day: '2027-01-16', startTime: '09:00', endTime: '08:30' }),
      ),
    ).toEqual(['endTime'])
    expect(
      schema.parse({ mode: 'freeform', name: ' Nettoyage ', day: '2027-01-16', startTime: '09:00', endTime: '12:00' }),
    ).toMatchObject({ name: 'Nettoyage' })
  })
})
