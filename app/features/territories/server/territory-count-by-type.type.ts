import type { TerritoryKindRef } from '~/features/territories/model/territory-kind.type'

export interface TerritoryCountByType {
  kind: TerritoryKindRef
  count: number
}

export function getTotalTerritoryCount(counts: TerritoryCountByType[]): number {
  return counts.reduce((sum, c) => sum + c.count, 0)
}
