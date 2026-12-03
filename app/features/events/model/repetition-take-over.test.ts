import { describe, expect, it } from 'vitest'
import { chainOf, takeOvers } from './repetition-take-over'

const rule = (id: number, validFrom: string, validUntil: string | null, weekDay = 3, eventKindId = 1) => ({
  id,
  eventKindId,
  weekDay,
  validFrom,
  validUntil,
})
const TODAY = '2026-12-03'
const ids = (rules: { id: number }[]) => rules.map(each => each.id)

describe('takeOvers', () => {
  it('pairs the repetition in force with the one of its kind starting the day after it ends', () => {
    const rules = [rule(1, '2026-11-04', '2026-12-08'), rule(2, '2026-12-09', null), rule(3, '2026-12-09', null, 3, 2)]
    expect([...takeOvers(rules, TODAY)].map(([id, next]) => [id, next.id])).toEqual([[1, 2]])
  })

  it('guesses nothing where several end and several start', () => {
    const rules = [
      rule(1, '2026-11-04', '2026-12-08', 1),
      rule(2, '2026-11-04', '2026-12-08', 2),
      rule(3, '2026-12-09', null, 4),
      rule(4, '2026-12-09', null, 5),
    ]
    expect(takeOvers(rules, TODAY).size).toBe(0)
  })
})

describe('chainOf', () => {
  it('follows every change to come, the one after the next too', () => {
    const rules = [
      rule(1, '2026-11-04', '2026-12-08'),
      rule(2, '2026-12-09', '2027-01-05'),
      rule(3, '2027-01-06', null),
      rule(4, '2026-11-04', null, 5),
    ]
    expect(ids(chainOf(rules, 1, TODAY))).toEqual([1, 2, 3])
    expect(ids(chainOf(rules, 2, TODAY))).toEqual([2, 3])
    expect(ids(chainOf(rules, 4, TODAY))).toEqual([4])
  })

  it('is empty for one that is not there', () => {
    expect(chainOf([rule(1, '2026-11-04', null)], 9, TODAY)).toEqual([])
  })
})
