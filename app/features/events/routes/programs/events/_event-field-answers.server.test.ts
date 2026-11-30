import { describe, expect, it } from 'vitest'
import { answersFrom } from './_event-field-answers.server'

// What « Modifier la réunion » sends for the kind's questions (D15, D60): one field per question, `field-<id>`.

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}
const fields = [
  { id: 1, type: 'text' as const },
  { id: 4, type: 'choice' as const },
  { id: 2, type: 'person' as const },
  { id: 3, type: 'date' as const },
]

describe('answersFrom', () => {
  it('reads each question the form sent, a person as a member', () => {
    expect(answersFrom(form({ 'field-1': 'Annexe', 'field-2': '42', 'field-3': '2027-04-01' }), fields)).toEqual([
      { fieldId: 1, value: 'Annexe' },
      { fieldId: 2, memberId: 42 },
      { fieldId: 3, value: '2027-04-01' },
    ])
  })

  it('clears a person or a choice left on « Aucun », and leaves out a question the form did not send', () => {
    expect(answersFrom(form({ 'field-2': '' }), fields)).toEqual([{ fieldId: 2, memberId: null }])
    expect(answersFrom(form({ 'field-4': '__none__' }), fields)).toEqual([{ fieldId: 4, value: '' }])
    expect(answersFrom(form({ name: 'Réunion' }), fields)).toEqual([])
  })

  it('sends a person that is not a member id as one, for the service to refuse rather than clear', () => {
    expect(answersFrom(form({ 'field-2': 'abc' }), fields)).toEqual([{ fieldId: 2, memberId: Number.NaN }])
  })
})
