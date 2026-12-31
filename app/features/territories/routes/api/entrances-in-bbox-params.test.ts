import { describe, expect, it } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { parseEntrancesInBboxParams } from './entrances-in-bbox-params'

const wideBbox = '48.0,2.0,49.0,3.0'

describe('parseEntrancesInBboxParams — edit mode (default)', () => {
  it('parses a valid bbox + territoryId when no mode is provided', () => {
    const params = new URLSearchParams({ bbox: wideBbox, territoryId: '42' })
    const result = parseEntrancesInBboxParams(params)
    expect(result).toEqual({
      mode: 'edit',
      bbox: { swLat: 48, swLng: 2, neLat: 49, neLng: 3 },
      territoryId: 42,
    })
  })

  it('rejects an empty bbox', () => {
    const params = new URLSearchParams({ territoryId: '42' })
    expect(parseEntrancesInBboxParams(params)).toBeNull()
  })

  it('rejects a bbox that is not four floats', () => {
    const params = new URLSearchParams({ bbox: '48,2,49', territoryId: '42' })
    expect(parseEntrancesInBboxParams(params)).toBeNull()
  })

  it('rejects a non-positive territoryId', () => {
    const params = new URLSearchParams({ bbox: wideBbox, territoryId: '0' })
    expect(parseEntrancesInBboxParams(params)).toBeNull()
  })

  it('rejects a non-numeric territoryId', () => {
    const params = new URLSearchParams({ bbox: wideBbox, territoryId: 'abc' })
    expect(parseEntrancesInBboxParams(params)).toBeNull()
  })
})

describe('parseEntrancesInBboxParams — create mode', () => {
  it('parses a valid bbox + TerritoryKindKey', () => {
    const params = new URLSearchParams({ bbox: wideBbox, mode: 'create', kind: TerritoryKindKey.Commerces })
    const result = parseEntrancesInBboxParams(params)
    expect(result).toEqual({
      mode: 'create',
      bbox: { swLat: 48, swLng: 2, neLat: 49, neLng: 3 },
      kind: TerritoryKindKey.Commerces,
      filters: {},
    })
  })

  it('reads the split tool’s filters: postcode, way in and street', () => {
    const params = new URLSearchParams({
      bbox: wideBbox,
      mode: 'create',
      kind: TerritoryKindKey.Classical,
      zip: '93260',
      access: '4',
      street: 'Coteaux',
    })
    expect(parseEntrancesInBboxParams(params)).toMatchObject({
      filters: { zip: '93260', access: 4, street: 'Coteaux' },
    })
  })

  it('ignores a way in that is not a number', () => {
    const params = new URLSearchParams({
      bbox: wideBbox,
      mode: 'create',
      kind: TerritoryKindKey.Classical,
      access: 'x',
    })
    expect(parseEntrancesInBboxParams(params)).toMatchObject({ filters: {} })
  })

  it('rejects a missing kind', () => {
    const params = new URLSearchParams({ bbox: wideBbox, mode: 'create' })
    expect(parseEntrancesInBboxParams(params)).toBeNull()
  })

  it('takes any type by its key, and rejects a missing one', () => {
    const keyed = new URLSearchParams({ bbox: wideBbox, mode: 'create', kind: '6f1d2a34-hostel' })
    expect(parseEntrancesInBboxParams(keyed)).toMatchObject({ mode: 'create', kind: '6f1d2a34-hostel' })
    const params = new URLSearchParams({ bbox: wideBbox, mode: 'create', kind: '' })
    expect(parseEntrancesInBboxParams(params)).toBeNull()
  })

  it('rejects an unknown mode', () => {
    const params = new URLSearchParams({ bbox: wideBbox, mode: 'delete', kind: TerritoryKindKey.Commerces })
    expect(parseEntrancesInBboxParams(params)).toBeNull()
  })

  it('rejects an empty bbox even when mode + kind are valid', () => {
    const params = new URLSearchParams({ mode: 'create', kind: TerritoryKindKey.Commerces })
    expect(parseEntrancesInBboxParams(params)).toBeNull()
  })

  it('ignores territoryId when mode is create', () => {
    const params = new URLSearchParams({
      bbox: wideBbox,
      mode: 'create',
      kind: '6f1d2a34-hostel',
      territoryId: '999',
    })
    const result = parseEntrancesInBboxParams(params)
    expect(result).toEqual({
      mode: 'create',
      bbox: { swLat: 48, swLng: 2, neLat: 49, neLng: 3 },
      kind: '6f1d2a34-hostel',
      filters: {},
    })
  })
})

describe('parseEntrancesInBboxParams — new mode (the editor creating a territory)', () => {
  it('parses a valid bbox + TerritoryKindKey', () => {
    const params = new URLSearchParams({ bbox: wideBbox, mode: 'new', kind: TerritoryKindKey.Classical })
    expect(parseEntrancesInBboxParams(params)).toEqual({
      mode: 'new',
      bbox: { swLat: 48, swLng: 2, neLat: 49, neLng: 3 },
      kind: TerritoryKindKey.Classical,
    })
  })

  it('takes any type by its key, and rejects a missing one', () => {
    const keyed = new URLSearchParams({ bbox: wideBbox, mode: 'new', kind: '6f1d2a34-hostel' })
    expect(parseEntrancesInBboxParams(keyed)).toMatchObject({ mode: 'new', kind: '6f1d2a34-hostel' })
    const params = new URLSearchParams({ bbox: wideBbox, mode: 'new', kind: '' })
    expect(parseEntrancesInBboxParams(params)).toBeNull()
  })
})
