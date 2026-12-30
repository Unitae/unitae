import { contentOf } from '~/features/territories/model/territory-draft'
import type { KindKey } from '~/features/territories/model/territory-kind.type'
import type { AggregatedEntrance } from '~/shared/types/entrance'

/** What there is to visit in a territory, the way its type counts it. */
export function computeTerritoryQuantity(kind: KindKey, entrances: AggregatedEntrance[]): number {
  return contentOf(kind, entrances)
}
