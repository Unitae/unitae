import { describe, expect, it } from 'vitest'
import { kindsMadeInBulk } from './batch-kinds'
import { TerritoryKindKey } from './territory-kind.type'

const { Classical, Commerces, Phone, Univ, Hotel } = TerritoryKindKey

describe('kindsMadeInBulk', () => {
  it('offers every type made by entrance, phones only where they are used', () => {
    expect(kindsMadeInBulk([], true)).toEqual([Classical, Commerces, Phone, Univ, Hotel])
    expect(kindsMadeInBulk([], false)).toEqual([Classical, Commerces, Univ, Hotel])
  })

  it('leaves out the types made by zone', () => {
    expect(kindsMadeInBulk([Classical, Phone], true)).toEqual([Commerces, Univ, Hotel])
  })

  it('offers nothing when every type is made by zone', () => {
    expect(kindsMadeInBulk([Classical, Commerces, Phone, Univ, Hotel], true)).toEqual([])
  })
})
