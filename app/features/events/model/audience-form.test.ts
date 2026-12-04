import { describe, expect, it } from 'vitest'
import { FOR_EVERYONE } from './audience'
import { AUDIENCE_FIELD, audienceFieldValue, readAudienceField } from './audience-form'

const form = (value?: string) => {
  const data = new FormData()
  if (value != null) data.set(AUDIENCE_FIELD, value)
  return data
}

describe('« Pour qui » as one field', () => {
  it('says nothing when the form does not carry it: the audience stays as it is', () => {
    expect(readAudienceField(form())).toBeUndefined()
  })

  it('reads the whole congregation', () => {
    expect(readAudienceField(form(audienceFieldValue(FOR_EVERYONE)))).toEqual(FOR_EVERYONE)
  })

  it('reads the groups, roles and people chosen, each once', () => {
    const value = JSON.stringify({ groups: [3, 1, 3], roles: [7], members: [] })
    expect(readAudienceField(form(value))).toEqual({ restricted: true, groups: [1, 3], roles: [7], members: [] })
  })

  it('reads « Certains seulement » with nobody chosen as private to nobody, for the save to refuse or keep', () => {
    const value = JSON.stringify({ groups: [], roles: [], members: [] })
    expect(readAudienceField(form(value))).toEqual({ restricted: true, groups: [], roles: [], members: [] })
  })

  it('leaves out what is no id, and says nothing of a value it cannot read', () => {
    const value = JSON.stringify({ groups: [0, -2, 1.5, '4', 5], roles: 'x', members: [9] })
    expect(readAudienceField(form(value))).toEqual({ restricted: true, groups: [5], roles: [], members: [9] })
    expect(readAudienceField(form('{not json'))).toBeUndefined()
    expect(readAudienceField(form('[1,2]'))).toBeUndefined()
  })

  it('writes the same choice the same way, whatever its order: an untouched field is no change', () => {
    const a = audienceFieldValue({ restricted: true, groups: [2, 1], roles: [], members: [4, 3] })
    const b = audienceFieldValue({ restricted: true, groups: [1, 2], roles: [], members: [3, 4] })
    expect(a).toBe(b)
  })

  it('writes rows without their mark as private: they restrict', () => {
    expect(audienceFieldValue({ restricted: false, groups: [1], roles: [], members: [] })).not.toBe(
      audienceFieldValue(FOR_EVERYONE),
    )
  })
})
