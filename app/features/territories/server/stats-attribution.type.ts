import type { TerritoryAttributionKind } from '~/features/territories/model/territory-attribution-kind.type'
import type { KindKey } from '~/features/territories/model/territory-kind.type'

export interface StatsAttribution {
  id: number
  territoryId: number
  territoryNumber: string
  territoryKind: KindKey
  type: TerritoryAttributionKind
  campaignId: number | null
  campaignRestPeriodDays: number | null
  startDate: Date
  endDate: Date | null
  lateDate: Date
}
