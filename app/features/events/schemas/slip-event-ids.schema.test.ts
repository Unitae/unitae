import { describe, expect, it } from 'vitest'
import { slipEventIdsSchema } from './slip-event-ids.schema'

describe('slipEventIdsSchema', () => {
  it('reads the ids of the address', () => {
    expect(slipEventIdsSchema.parse('12,15')).toEqual([12, 15])
  })

  it('refuses an empty selection, anything that is no id, and more than a selection holds', () => {
    for (const value of ['', '12,', 'a', '1.5', '-3', '0', Array.from({ length: 501 }, (_, i) => i + 1).join(',')]) {
      expect(slipEventIdsSchema.safeParse(value).success, value.slice(0, 10)).toBe(false)
    }
  })
})
