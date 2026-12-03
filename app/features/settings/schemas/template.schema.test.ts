import { describe, expect, it } from 'vitest'
import { updateTemplateSchema, upsertPartSchema, upsertServicePartSchema } from './template.schema'

function baseInput() {
  return {
    intent: 'upsert-part',
    partName: 'Bible reading',
    partOrder: 1,
  }
}

describe('upsertPartSchema role labels (Layer 6)', () => {
  it('accepts and passes through both label fields', () => {
    const parsed = upsertPartSchema.safeParse({
      ...baseInput(),
      partSpeakerLabel: 'Student',
      partReaderLabel: 'Householder',
    })

    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.partSpeakerLabel).toBe('Student')
      expect(parsed.data.partReaderLabel).toBe('Householder')
    }
  })

  it('accepts a missing label and yields undefined', () => {
    const parsed = upsertPartSchema.safeParse(baseInput())

    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.partSpeakerLabel).toBeUndefined()
      expect(parsed.data.partReaderLabel).toBeUndefined()
    }
  })

  it('trims leading/trailing whitespace on labels', () => {
    const parsed = upsertPartSchema.safeParse({
      ...baseInput(),
      partSpeakerLabel: '  Student  ',
      partReaderLabel: '\tHouseholder\n',
    })

    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.partSpeakerLabel).toBe('Student')
      expect(parsed.data.partReaderLabel).toBe('Householder')
    }
  })

  it('rejects labels longer than 50 characters', () => {
    const parsed = upsertPartSchema.safeParse({
      ...baseInput(),
      partSpeakerLabel: 'x'.repeat(51),
    })

    expect(parsed.success).toBe(false)
  })

  // Same round-trip contract as program-edit.schema: empty-string collapses to
  // undefined so the caller's `?? null` normalization produces DB NULL (clear
  // the value) rather than storing '' (which would look "set" but read empty).
  it('coerces an empty-string input to undefined so the caller can normalize to null', () => {
    const parsed = upsertPartSchema.safeParse({
      ...baseInput(),
      partSpeakerLabel: '',
      partReaderLabel: '',
    })

    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.partSpeakerLabel).toBeUndefined()
      expect(parsed.data.partReaderLabel).toBeUndefined()
    }
  })
})

describe('updateTemplateSchema', () => {
  // Documented in the schema itself; this locks the shape.
  it('accepts a payload with only intent + color (system template case)', () => {
    const parsed = updateTemplateSchema.safeParse({
      intent: 'update-template',
      color: '#abcdef',
    })

    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.color).toBe('#abcdef')
      expect(parsed.data.name).toBeUndefined()
    }
  })

  // A page opened before the day and hours left it (D77) still posts them: read, and dropped.
  it('reads the name and drops the day and hours an older page still posts', () => {
    const parsed = updateTemplateSchema.parse({
      intent: 'update-template',
      name: 'Réunion',
      weekDay: '3',
      color: '#123456',
      startTime: '7pm',
      endTime: '21:00',
    })

    expect(parsed).toEqual({ intent: 'update-template', name: 'Réunion', color: '#123456' })
  })

  it('rejects an empty name when one is provided', () => {
    const parsed = updateTemplateSchema.safeParse({
      intent: 'update-template',
      name: '',
      color: '#123456',
    })

    expect(parsed.success).toBe(false)
  })
})

describe('what a template duty may go to', () => {
  const read = (fields: object) =>
    upsertServicePartSchema.parse({ intent: 'upsert-service-role', roleName: 'Sono', ...fields }).holders

  it('is read from a form that asks, left out of one that does not', () => {
    expect(read({ asksHolders: '1', allowsGroup: 'on' })).toEqual({ allowsGroup: true, allowsText: false })
    expect(read({ asksHolders: '1' })).toEqual({ allowsGroup: false, allowsText: false })
    expect(read({})).toBeUndefined()
  })
})
