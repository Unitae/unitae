import { describe, expect, it } from 'vitest'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { AggregatedEntrance } from '~/shared/types/entrance'
import { computeTerritoryQuantity } from './compute-territory-quantity'

function makeEntrance(overrides: { homes?: number; phones?: number } = {}): AggregatedEntrance {
  return {
    id: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    kind: EntranceKind.Residential,
    territoryKindId: null,
    shopKind: '',
    notes: '',
    access: null,
    isPMR: null,
    isOpenEarly: null,
    isMailboxOpen: null,
    latitude: null,
    longitude: null,
    congregationId: 1,
    street: 'Rue de la Paix',
    zip: '75001',
    number: '1',
    homes: overrides.homes ?? 0,
    phones: overrides.phones ?? 0,
    liberals: 0,
    entranceNotes: '',
    buildings: [
      {
        id: 1,
        number: '1',
        street: 'Rue de la Paix',
        streetNormalized: 'rue de la paix',
        zip: '75001',
        latitude: null,
        longitude: null,
        active: true,
        inTerritory: true,
        inOpenData: false,
        lastSeenInSourceAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        prospectionDate: null,
        notes: '',
        importantNotes: '',
        congregationId: 1,
      },
    ],
  }
}

describe('computeTerritoryQuantity', () => {
  it('retourne la somme des foyers pour un territoire classique', () => {
    const entrances = [makeEntrance({ homes: 10 }), makeEntrance({ homes: 20 })]
    expect(computeTerritoryQuantity(TerritoryKindKey.Classical, entrances)).toBe(30)
  })

  it('counts the entrances of a type of the congregation, whatever homes they have', () => {
    const entrances = [makeEntrance({ homes: 5 }), makeEntrance({ homes: 15 })]
    expect(computeTerritoryQuantity('9b7c5e10-campus', entrances)).toBe(2)
  })

  it('utilise les téléphones en fallback quand les foyers sont absents pour un territoire classique', () => {
    const entrance = makeEntrance({ phones: 8 })
    entrance.homes = 0
    expect(computeTerritoryQuantity(TerritoryKindKey.Classical, [entrance])).toBe(8)
  })

  it('retourne la somme des téléphones pour un territoire téléphone', () => {
    const entrances = [makeEntrance({ phones: 12 }), makeEntrance({ phones: 8 })]
    expect(computeTerritoryQuantity(TerritoryKindKey.Phone, entrances)).toBe(20)
  })

  it("retourne le nombre d'allées pour un territoire commerces", () => {
    const entrances = [makeEntrance(), makeEntrance(), makeEntrance()]
    expect(computeTerritoryQuantity(TerritoryKindKey.Commerces, entrances)).toBe(3)
  })

  it("retourne le nombre d'allées pour un territoire d’un type de l’assemblée", () => {
    const entrances = [makeEntrance(), makeEntrance()]
    expect(computeTerritoryQuantity('6f1d2a34-hostel', entrances)).toBe(2)
  })

  it("retourne 0 quand il n'y a pas d'allées", () => {
    expect(computeTerritoryQuantity(TerritoryKindKey.Classical, [])).toBe(0)
    expect(computeTerritoryQuantity(TerritoryKindKey.Phone, [])).toBe(0)
    expect(computeTerritoryQuantity(TerritoryKindKey.Commerces, [])).toBe(0)
  })
})
