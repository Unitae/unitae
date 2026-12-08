import { describe, expect, it } from 'vitest'
import { FOR_EVERYONE } from '~/features/events/model/audience'
import { repetitionValuesFrom } from './_repetition-form.server'

const form = {
  fields: [
    { id: 1, name: 'Lieu', type: 'text' as const, options: [], showOnDocuments: false },
    { id: 2, name: 'Chez', type: 'person' as const, options: [], showOnDocuments: false },
    { id: 3, name: 'Format', type: 'choice' as const, options: ['Hybride'], showOnDocuments: false },
  ],
  duties: [{ id: 7, name: 'Conducteur', scheduleName: 'Conducteurs', allowsGroup: false, allowsText: false }],
  audience: null,
}

const offered = {
  ...form,
  audience: { value: FOR_EVERYONE, choices: { groups: [], roles: [], people: [] } },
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
        assignees: { 7: { kind: 'person', id: 41 } },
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

  // « Pour qui »: read where the form offers it, nowhere else; absent, the repetition keeps its own.
  it('reads who it is for only where the form offers it', () => {
    const chosen = sent({ audience: JSON.stringify({ groups: [5], roles: [], members: [] }) })
    expect(repetitionValuesFrom(chosen, offered)).toEqual({
      values: { fieldValues: {}, assignees: {}, audience: { restricted: true, groups: [5], roles: [], members: [] } },
    })
    expect(repetitionValuesFrom(chosen, form)).toEqual({ values: { fieldValues: {}, assignees: {} } })
    expect(repetitionValuesFrom(sent({}), offered)).toEqual({ values: { fieldValues: {}, assignees: {} } })
  })
})
