import { describe, expect, it } from 'vitest'
import { repetitionCreationSchema, repetitionValuesSchema } from './repetition.schema'

const valid = { weekDay: '3', startTime: '09:30', endTime: '11:00', validFrom: '2026-12-09', validUntil: '', name: '' }

describe('repetitionCreationSchema', () => {
  it('reads a repetition of hours, its name blank as none and no last day', () => {
    expect(repetitionCreationSchema({ wholeDays: false }).parse(valid)).toEqual({
      weekDay: 3,
      startTime: '09:30',
      endTime: '11:00',
      validFrom: '2026-12-09',
      validUntil: undefined,
      name: undefined,
    })
  })

  it('refuses a weekday outside Sunday to Saturday, hours that are not HH:MM, an end before its start', () => {
    const schema = repetitionCreationSchema({ wholeDays: false })
    const issues = (input: object) =>
      schema.safeParse({ ...valid, ...input }).error?.issues.map(issue => issue.path.join('.')) ?? []
    expect(issues({ weekDay: '7' })).toEqual(['weekDay'])
    expect(issues({ startTime: '9h30' })).toEqual(['startTime'])
    expect(issues({ endTime: '09:00' })).toEqual(['endTime'])
    expect(issues({ validFrom: '2026-02-30' })).toEqual(['validFrom'])
    expect(issues({ validUntil: '2026-12-01' })).toEqual(['validUntil'])
  })

  it('asks no hours of a kind of whole days', () => {
    expect(
      repetitionCreationSchema({ wholeDays: true }).safeParse({ ...valid, startTime: '', endTime: '' }).success,
    ).toBe(true)
  })
})

describe('repetitionValuesSchema', () => {
  it('reads a name, trimmed, blank as none', () => {
    expect(repetitionValuesSchema.parse({ name: '  Visio ' })).toEqual({ name: 'Visio' })
    expect(repetitionValuesSchema.parse({ name: '   ' })).toEqual({ name: undefined })
  })
})
