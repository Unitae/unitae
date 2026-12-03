import { describe, expect, it } from 'vitest'
import { repetitionChangeSchema, repetitionCreationSchema } from './repetition.schema'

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

// « Modifier la règle de récurrence » (plan 7d-3a): its rhythm and name, from a date.
describe('repetitionChangeSchema', () => {
  const change = { weekDay: '1', startTime: '10:00', endTime: '11:30', from: '2026-12-09', name: ' Visio ' }
  const schema = repetitionChangeSchema({ wholeDays: false })
  const issues = (input: object) =>
    schema.safeParse({ ...change, ...input }).error?.issues.map(issue => issue.path.join('.')) ?? []

  it('reads its weekday, hours, name and date, the prepared events left unless asked', () => {
    expect(schema.parse(change)).toEqual({ ...change, weekDay: 1, name: 'Visio', movePrepared: false })
    expect(schema.parse({ ...change, movePrepared: 'on' }).movePrepared).toBe(true)
  })

  it('refuses the same rhythm a new repetition is refused, and no date', () => {
    expect(issues({ weekDay: '7' })).toEqual(['weekDay'])
    expect(issues({ startTime: '' })).toEqual(['startTime'])
    expect(issues({ endTime: '09:00' })).toEqual(['endTime'])
    expect(issues({ from: '' })).toEqual(['from'])
    expect(issues({ from: '2026-02-30' })).toEqual(['from'])
  })

  it('asks no hours of a kind of whole days', () => {
    const { startTime: _start, endTime: _end, ...days } = change
    expect(repetitionChangeSchema({ wholeDays: true }).safeParse(days).success).toBe(true)
  })
})
