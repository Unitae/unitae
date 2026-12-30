import type { TerritoryKind } from './territory-kind'
import { TerritoryKindKey } from './territory-kind.type'

/**
 * The types *Create in bulk* offers: it picks entrances, so a type made by zone is not one of them. Phone territories
 * only where the congregation uses them.
 */
export function kindsMadeInBulk<T extends Pick<TerritoryKind, 'key' | 'mode'>>(
  kinds: readonly T[],
  phoneTypeActive: boolean,
): T[] {
  return kinds.filter(kind => kind.mode !== 'Zone' && (phoneTypeActive || kind.key !== TerritoryKindKey.Phone))
}
