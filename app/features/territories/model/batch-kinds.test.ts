import { describe, expect, it } from 'vitest'
import { kindsMadeInBulk } from './batch-kinds'
import { TerritoryKindKey } from './territory-kind.type'

const { Classical, Commerces, Phone } = TerritoryKindKey
const kinds = (byZone: string[] = []) =>
  [Classical, Phone, Commerces, 'c4e1-hostels'].map(key => ({
    key,
    mode: byZone.includes(key) ? ('Zone' as const) : ('Entrance' as const),
  }))
const offered = (byZone: string[], phoneTypeActive: boolean) =>
  kindsMadeInBulk(kinds(byZone), phoneTypeActive).map(kind => kind.key)

describe('kindsMadeInBulk', () => {
  it('offers every type made by entrance, phones only where they are used', () => {
    expect(offered([], true)).toEqual([Classical, Phone, Commerces, 'c4e1-hostels'])
    expect(offered([], false)).toEqual([Classical, Commerces, 'c4e1-hostels'])
  })

  it('leaves out the types made by zone', () => {
    expect(offered([Classical, Phone], true)).toEqual([Commerces, 'c4e1-hostels'])
  })

  it('offers nothing when every type is made by zone', () => {
    expect(offered([Classical, Commerces, Phone, 'c4e1-hostels'], true)).toEqual([])
  })
})
