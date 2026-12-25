import { describe, expect, it } from 'vitest'
import { publisherFormSchema } from './publisher.schema'

const baseInput = {
  firstname: 'Jean',
  lastname: 'Dupont',
  gender: 'male' as const,
  kind: 'unbaptized' as const,
}

// The pioneer type is not a member field any more — it is an enrolment, appointed from the pioneer
// section of the record. The new and edit pages share one schema: it must parse without one, and must
// not smuggle one back in.
describe.each([['publisherFormSchema', publisherFormSchema]])('%s — no pioneer type', (_name, schema) => {
  it('parses without a type field', () => {
    const result = schema.safeParse(baseInput)
    expect(result.success).toBe(true)
  })

  it('does not carry a type through to the parsed value', () => {
    const result = schema.safeParse({ ...baseInput, type: 'pionnier-permanant' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data).not.toHaveProperty('type')
  })
})

describe.each([['publisherFormSchema', publisherFormSchema]])('%s — phone validation', (_name, schema) => {
  it('accepts an empty phone (optional)', () => {
    const result = schema.safeParse({ ...baseInput, phone: '' })
    expect(result.success).toBe(true)
  })

  it('accepts an omitted phone (defaults to empty)', () => {
    const result = schema.safeParse(baseInput)
    expect(result.success).toBe(true)
  })

  it('accepts a French local-format number', () => {
    const result = schema.safeParse({ ...baseInput, phone: '06 12 34 56 78' })
    expect(result.success).toBe(true)
  })

  it('accepts an international E.164 number', () => {
    const result = schema.safeParse({ ...baseInput, phone: '+33612345678' })
    expect(result.success).toBe(true)
  })

  it('accepts a phone with dashes and parentheses', () => {
    const result = schema.safeParse({ ...baseInput, phone: '+1 (555) 123-4567' })
    expect(result.success).toBe(true)
  })

  it('rejects a phone containing letters', () => {
    const result = schema.safeParse({ ...baseInput, phone: 'hello world' })
    expect(result.success).toBe(false)
  })

  it('rejects a phone shorter than 6 digits worth of characters', () => {
    const result = schema.safeParse({ ...baseInput, phone: '123' })
    expect(result.success).toBe(false)
  })

  it('rejects an implausibly long phone (>20 characters)', () => {
    const result = schema.safeParse({ ...baseInput, phone: '1234567890123456789012345' })
    expect(result.success).toBe(false)
  })

  it('rejects a phone containing punctuation other than allowed separators', () => {
    const result = schema.safeParse({ ...baseInput, phone: '+33/6-12-34-56-78' })
    expect(result.success).toBe(false)
  })
})

describe.each([['publisherFormSchema', publisherFormSchema]])('%s — name normalization', (_name, schema) => {
  it('rejects an empty firstname', () => {
    const result = schema.safeParse({ ...baseInput, firstname: '' })
    expect(result.success).toBe(false)
  })

  it('rejects a firstname that is only whitespace', () => {
    const result = schema.safeParse({ ...baseInput, firstname: '   ' })
    expect(result.success).toBe(false)
  })

  it('trims leading and trailing whitespace on firstname', () => {
    const result = schema.safeParse({ ...baseInput, firstname: '  Marie  ' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.firstname).toBe('Marie')
  })

  it('trims leading and trailing whitespace on lastname', () => {
    const result = schema.safeParse({ ...baseInput, lastname: '\tDupont\t' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.lastname).toBe('Dupont')
  })

  it('accepts hyphens and apostrophes in names', () => {
    const result = schema.safeParse({ ...baseInput, firstname: 'Jean-Claude', lastname: "O'Brien" })
    expect(result.success).toBe(true)
  })

  it('accepts diacritics in names', () => {
    const result = schema.safeParse({ ...baseInput, firstname: 'Zoé', lastname: 'Müller' })
    expect(result.success).toBe(true)
  })

  it('rejects a firstname longer than 100 characters', () => {
    const result = schema.safeParse({ ...baseInput, firstname: 'a'.repeat(101) })
    expect(result.success).toBe(false)
  })

  it('rejects a lastname longer than 100 characters', () => {
    const result = schema.safeParse({ ...baseInput, lastname: 'b'.repeat(101) })
    expect(result.success).toBe(false)
  })

  it('accepts a firstname exactly at the 100-character boundary', () => {
    const result = schema.safeParse({ ...baseInput, firstname: 'a'.repeat(100) })
    expect(result.success).toBe(true)
  })
})

describe.each([['publisherFormSchema', publisherFormSchema]])('%s — arrival date', (_name, schema) => {
  it('accepts a date from the date input, or none', () => {
    expect(schema.safeParse({ ...baseInput, arrivedAt: '2026-09-15' }).success).toBe(true)
    expect(schema.safeParse({ ...baseInput, arrivedAt: '' }).success).toBe(true)
  })

  // Only a crafted request sends these: the date input cannot.
  it.each(['2026-02-30', '15/09/2026', 'soon'])('refuses %s', arrivedAt => {
    expect(schema.safeParse({ ...baseInput, arrivedAt }).success).toBe(false)
  })
})

// The nomination is one choice, so a brother cannot be both elder and ministerial servant, and a sister is neither,
// whatever the form says.
describe('publisherFormSchema — nomination', () => {
  const parse = (fields: Record<string, string>) =>
    publisherFormSchema.parse({ ...baseInput, kind: 'baptized', baptismDate: '2010-05-15', ...fields })

  it('makes a brother an elder or a ministerial servant, never both', () => {
    expect(parse({ nomination: 'elder' })).toMatchObject({ isHelder: true, isServant: false })
    expect(parse({ nomination: 'servant' })).toMatchObject({ isHelder: false, isServant: true })
    expect(parse({ nomination: 'none' })).toMatchObject({ isHelder: false, isServant: false })
  })

  it('names no sister to either', () => {
    expect(parse({ gender: 'female', nomination: 'elder' })).toMatchObject({ isHelder: false, isServant: false })
  })

  it('reads the dates as calendar days, and refuses a date that is not one', () => {
    expect(parse({ birthDate: '1981-05-14' }).birthDate).toBe('1981-05-14')
    expect(publisherFormSchema.safeParse({ ...baseInput, birthDate: '14/05/1981' }).success).toBe(false)
  })
})

describe('publisherFormSchema — kind of person', () => {
  const baptismFields = { baptismDate: '2010-05-15', isAnointed: 'on', nomination: 'elder' }

  it('asks which kind', () => {
    expect(publisherFormSchema.safeParse({ ...baseInput, kind: undefined }).success).toBe(false)
    expect(publisherFormSchema.safeParse({ ...baseInput, kind: 'visitor' }).success).toBe(false)
  })

  it('asks a baptized publisher for their baptism date', () => {
    const result = publisherFormSchema.safeParse({ ...baseInput, kind: 'baptized', baptismDate: '' })
    expect(result.success).toBe(false)
    expect(result.error?.issues.map(issue => issue.path)).toEqual([['baptismDate']])
  })

  it('keeps what belongs to a baptized publisher', () => {
    expect(publisherFormSchema.parse({ ...baseInput, kind: 'baptized', ...baptismFields })).toMatchObject({
      isPublisher: true,
      baptismDate: '2010-05-15',
      isAnointed: true,
      isHelder: true,
    })
  })

  // The form hides those fields: only a crafted request, or one sent as the choice changed, carries them.
  it.each([
    ['unbaptized', true],
    ['student', false],
  ])('drops it for %s', (kind, isPublisher) => {
    expect(publisherFormSchema.parse({ ...baseInput, kind, ...baptismFields })).toMatchObject({
      isPublisher,
      baptismDate: '',
      isAnointed: false,
      isHelder: false,
      isServant: false,
    })
  })
})
