import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { KindField } from '~/features/events/model/kind-field.type'
import { EventFieldInputs, peopleFor } from './EventFieldInputs'

// « Informations » on « Modifier la réunion » and « Créer un nouvel évènement » (D15, D60): every sort of question renders with
// no answer yet, and a refused one is marked and described.

const field = (id: number, type: KindField['type'], options: string[] = []): KindField => ({
  id,
  name: `Q${String(id)}`,
  type,
  options,
  showOnDocuments: true,
})
const FIELDS = [
  field(1, 'text'),
  field(2, 'longText'),
  field(3, 'choice', ['Sur place', 'Hybride']),
  field(4, 'link'),
  field(5, 'date'),
  field(6, 'person'),
]

const render = (errors?: Record<string, string[]>) =>
  renderToStaticMarkup(createElement(EventFieldInputs, { form: { fields: FIELDS, answers: [], people: [] }, errors }))

describe('EventFieldInputs', () => {
  it('renders every sort of question with no answer', () => {
    const html = render()
    for (const { id } of FIELDS) expect(html).toContain(`Q${String(id)}`)
  })

  it('caps what a text can hold', () => {
    const html = render()
    for (const max of [500, 5000, 2000]) expect(html).toContain(`maxLength="${String(max)}"`)
  })

  it('marks a refused date or choice and points to why', () => {
    for (const id of [3, 5]) {
      const html = render({ [`field-${String(id)}`]: ['Non'] })
      expect(html).toContain(`aria-describedby="field-${String(id)}-error"`)
      expect(html).toContain('aria-invalid="true"')
    }
  })
})

describe('peopleFor', () => {
  const people = [{ id: 1, firstname: 'Alain', lastname: 'DUBOIS' }]
  const named = [{ id: 9, firstname: 'Parti', lastname: 'AILLEURS' }]

  it('offers a member who has left only in the question naming them', () => {
    expect(peopleFor({ people, named }, { fieldId: 6, value: '', memberId: 9 }).map(p => p.id)).toEqual([9, 1])
    expect(peopleFor({ people, named }, { fieldId: 7, value: '', memberId: 1 }).map(p => p.id)).toEqual([1])
    expect(peopleFor({ people, named }, undefined).map(p => p.id)).toEqual([1])
  })
})
