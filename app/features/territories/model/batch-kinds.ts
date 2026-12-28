import { TerritoryKindKey } from './territory-kind.type'

/** In the order the type list shows them. */
const KINDS = [
  TerritoryKindKey.Classical,
  TerritoryKindKey.Commerces,
  TerritoryKindKey.Phone,
  TerritoryKindKey.Univ,
  TerritoryKindKey.Hotel,
]

/**
 * The types *Create in bulk* offers: it picks entrances, so a type made by zone is not one of them. Phone territories
 * only where the congregation uses them.
 */
export function kindsMadeInBulk(madeByZone: TerritoryKindKey[], phoneTypeActive: boolean): TerritoryKindKey[] {
  return KINDS.filter(kind => !madeByZone.includes(kind) && (phoneTypeActive || kind !== TerritoryKindKey.Phone))
}
