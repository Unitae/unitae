import type { AttributionCategory } from '~/features/territories/model/attribution-category'
import type { KindKey } from '~/features/territories/model/territory-kind.type'

export interface StatsFilterParams {
  territoryKind: KindKey[]
  attributionKind: AttributionCategory[]
  startDate: Date
  endDate: Date
  groupId?: number
}
