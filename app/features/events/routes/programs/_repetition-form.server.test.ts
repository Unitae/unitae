import { describe, expect, it } from 'vitest'
import { repetitionValuesFrom } from './_repetition-form.server'

const form = {
  fields: [
    { id: 1, name: 'Lieu', type: 'text' as const, options: [], showOnDocuments: false },
    { id: 2, name: 'Chez', type: 'person' as const, options: [], showOnDocuments: false },
    { id: 3, name: 'Format', type: 'choice' as const, options: ['Hybride'], showOnDocuments: false },
  ],
  duties: [{ id: 7, name: 'Conducteur', scheduleName: 'Conducteurs' }],
}

const sent = (entries: Record<string, string>) => {
  const formData = new FormData()
  for (const [key, value] of Object.entries(entries)) formData.set(key, value)
  return formData
}

describe('repetitionValuesFrom', () => {
  it('reads each answer and duty, leaving out the blank ones', () => {
    expect(
      repetitionValuesFrom(
        sent({ 'field-1': ' Salle du Royaume ', 'field-2': '40', 'field-3': '__none__', 'duty-7': '41' }),
        form,
      ),
    ).toEqual({
      values: {
        fieldValues: { 1: { value: 'Salle du Royaume', memberId: null }, 2: { value: '', memberId: 40 } },
        assignees: { 7: 41 },
      },
    })
    expect(repetitionValuesFrom(sent({ 'field-1': '', 'field-2': '', 'duty-7': '' }), form)).toEqual({
      values: { fieldValues: {}, assignees: {} },
    })
  })

  it('refuses an answer the question would refuse, under it', () => {
    const parsed = repetitionValuesFrom(sent({ 'field-3': 'Autre' }), form)
    expect(parsed).toHaveProperty(['errors', 'field-3'])
  })
})
