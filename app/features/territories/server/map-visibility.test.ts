import { describe, expect, it } from 'vitest'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import {
  availableForCreateWhere,
  contentPresentClause,
  entrancesOfKind,
  freeEntranceFilterWhere,
  mapVisibleWhere,
} from './map-visibility'

// Keys the code knows nothing about.
const HOSTEL = '6f1d2a34-hostel'
const MARKET = '9b7c5e10-market'

const digicodeUnknown = {
  AND: [{ homes: null }, { accesses: { some: { type: TerritoryAccess.Code } } }],
}

describe('entrancesOfKind', () => {
  it.each([
    [TerritoryKindKey.Classical, { kind: EntranceKind.Residential }],
    [TerritoryKindKey.Phone, { kind: EntranceKind.Residential }],
    [TerritoryKindKey.Commerces, { kind: EntranceKind.Commerce }],
    [HOSTEL, { territoryKind: { key: HOSTEL } }],
  ])('gives what the territories of %s are made from', (kind, where) => {
    expect(entrancesOfKind(kind)).toEqual(where)
  })
})

describe('contentPresentClause', () => {
  it('returns null for Commerces territories (prospection alone is enough)', () => {
    expect(contentPresentClause(TerritoryKindKey.Commerces, { phoneTypeActive: true })).toBeNull()
    expect(contentPresentClause(TerritoryKindKey.Commerces, { phoneTypeActive: false })).toBeNull()
  })

  it('returns null for a type of the congregation', () => {
    expect(contentPresentClause(HOSTEL, { phoneTypeActive: true })).toBeNull()
  })

  it('returns null for one that has only zones', () => {
    expect(contentPresentClause(MARKET, { phoneTypeActive: false })).toBeNull()
  })

  it('Classical with phone toggle ON requires homes > 0 or digicode-unknown', () => {
    expect(contentPresentClause(TerritoryKindKey.Classical, { phoneTypeActive: true })).toEqual({
      OR: [{ homes: { gt: 0 } }, digicodeUnknown],
    })
  })

  it('Classical with phone toggle OFF falls back to homes OR phones OR digicode-unknown', () => {
    expect(contentPresentClause(TerritoryKindKey.Classical, { phoneTypeActive: false })).toEqual({
      OR: [{ homes: { gt: 0 } }, { phones: { gt: 0 } }, digicodeUnknown],
    })
  })

  it('Phone requires phones > 0 or digicode-unknown', () => {
    expect(contentPresentClause(TerritoryKindKey.Phone, { phoneTypeActive: true })).toEqual({
      OR: [{ phones: { gt: 0 } }, digicodeUnknown],
    })
  })
})

describe('mapVisibleWhere', () => {
  it('always includes the own-territory branch, keyed by territoryId', () => {
    const result = mapVisibleWhere(TerritoryKindKey.Classical, 42, { phoneTypeActive: true })
    expect(result.OR?.[0]).toEqual({ territories: { some: { id: 42 } } })
  })

  it('wraps the content clause under a prospected-buildings AND for residential kinds', () => {
    const result = mapVisibleWhere(TerritoryKindKey.Classical, 1, { phoneTypeActive: true })
    expect(result.OR?.[1]).toEqual({
      AND: [
        { buildings: { some: { prospectionDate: { not: null } } } },
        { OR: [{ homes: { gt: 0 } }, digicodeUnknown] },
      ],
    })
  })

  it('drops the content clause for non-residential kinds — prospection alone', () => {
    const result = mapVisibleWhere(TerritoryKindKey.Commerces, 1, { phoneTypeActive: true })
    expect(result.OR?.[1]).toEqual({ buildings: { some: { prospectionDate: { not: null } } } })
  })

  it('composes the Classical toggle-off clause into the prospected branch', () => {
    const result = mapVisibleWhere(TerritoryKindKey.Classical, 7, { phoneTypeActive: false })
    expect(result).toEqual({
      OR: [
        { territories: { some: { id: 7 } } },
        {
          AND: [
            { buildings: { some: { prospectionDate: { not: null } } } },
            { OR: [{ homes: { gt: 0 } }, { phones: { gt: 0 } }, digicodeUnknown] },
          ],
        },
      ],
    })
  })

  it('composes the Phone clause into the prospected branch', () => {
    const result = mapVisibleWhere(TerritoryKindKey.Phone, 3, { phoneTypeActive: true })
    expect(result).toEqual({
      OR: [
        { territories: { some: { id: 3 } } },
        {
          AND: [
            { buildings: { some: { prospectionDate: { not: null } } } },
            { OR: [{ phones: { gt: 0 } }, digicodeUnknown] },
          ],
        },
      ],
    })
  })
})

describe('availableForCreateWhere', () => {
  const prospectedAndActive = { buildings: { some: { active: true, prospectionDate: { not: null } } } }

  it('excludes entrances already attached to a territory of the same kind', () => {
    const result = availableForCreateWhere(TerritoryKindKey.Commerces, { phoneTypeActive: true })
    expect(result.AND).toContainEqual({ territories: { none: { kind: { key: TerritoryKindKey.Commerces } } } })
  })

  it('always requires at least one active building with a prospection date', () => {
    for (const kind of [
      TerritoryKindKey.Classical,
      TerritoryKindKey.Phone,
      TerritoryKindKey.Commerces,
      HOSTEL,
      MARKET,
    ]) {
      const result = availableForCreateWhere(kind, { phoneTypeActive: false })
      expect(result.AND).toContainEqual(prospectedAndActive)
    }
  })

  it('Classical with phone toggle ON only shows intercom / doorbell / (code + isOpenEarly)', () => {
    const result = availableForCreateWhere(TerritoryKindKey.Classical, { phoneTypeActive: true })
    expect(result).toEqual({
      AND: [
        { territories: { none: { kind: { key: TerritoryKindKey.Classical } } } },
        prospectedAndActive,
        {
          OR: [
            { access: TerritoryAccess.Intercom },
            { access: TerritoryAccess.Doorbell },
            { access: TerritoryAccess.Code, isOpenEarly: true },
          ],
        },
      ],
    })
  })

  it('Classical with phone toggle OFF widens the code branch to any code entrance', () => {
    const result = availableForCreateWhere(TerritoryKindKey.Classical, { phoneTypeActive: false })
    expect(result.AND).toContainEqual({
      OR: [
        { access: TerritoryAccess.Intercom },
        { access: TerritoryAccess.Doorbell },
        { access: TerritoryAccess.Code },
      ],
    })
  })

  it('Phone requires phones > 0 or a code-locked entrance that stays locked in the morning', () => {
    const result = availableForCreateWhere(TerritoryKindKey.Phone, { phoneTypeActive: true })
    expect(result).toEqual({
      AND: [
        { territories: { none: { kind: { key: TerritoryKindKey.Phone } } } },
        prospectedAndActive,
        {
          OR: [{ phones: { gt: 0 } }, { access: TerritoryAccess.Code, isOpenEarly: false }],
        },
      ],
    })
  })

  it('Phone clause is independent of phoneTypeActive (tab loader gates access to the whole flow)', () => {
    const on = availableForCreateWhere(TerritoryKindKey.Phone, { phoneTypeActive: true })
    const off = availableForCreateWhere(TerritoryKindKey.Phone, { phoneTypeActive: false })
    expect(off).toEqual(on)
  })

  it('Commerces has no access clause — prospection + not-already-typed is enough', () => {
    const result = availableForCreateWhere(TerritoryKindKey.Commerces, { phoneTypeActive: false })
    expect(result).toEqual({
      AND: [{ territories: { none: { kind: { key: TerritoryKindKey.Commerces } } } }, prospectedAndActive],
    })
  })

  it('A type of the congregation has no access clause', () => {
    const result = availableForCreateWhere(HOSTEL, { phoneTypeActive: true })
    expect(result).toEqual({
      AND: [{ territories: { none: { kind: { key: HOSTEL } } } }, prospectedAndActive],
    })
  })

  it('nor has one that has only zones', () => {
    const result = availableForCreateWhere(MARKET, { phoneTypeActive: false })
    expect(result).toEqual({
      AND: [{ territories: { none: { kind: { key: MARKET } } } }, prospectedAndActive],
    })
  })
})

describe('freeEntranceFilterWhere', () => {
  it('filters nothing without a filter', () => {
    expect(freeEntranceFilterWhere({})).toEqual({})
    expect(freeEntranceFilterWhere({ zip: '', access: null, street: '  ' })).toEqual({})
  })

  it('keeps every filter it is given: postcode, way in and street', () => {
    expect(freeEntranceFilterWhere({ zip: '93260', access: TerritoryAccess.Code, street: 'Rue des Coteaux' })).toEqual({
      AND: [
        { buildings: { some: { zip: '93260' } } },
        { OR: [{ access: TerritoryAccess.Code }, { accesses: { some: { type: TerritoryAccess.Code } } }] },
        { buildings: { some: { streetNormalized: { contains: 'rue des coteaux' } } } },
      ],
    })
  })

  it('compares the street without accents or case', () => {
    expect(freeEntranceFilterWhere({ street: 'Allée Émile' })).toEqual({
      AND: [{ buildings: { some: { streetNormalized: { contains: 'allee emile' } } } }],
    })
  })
})
