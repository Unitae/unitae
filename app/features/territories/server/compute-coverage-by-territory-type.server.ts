import { kindNameOfOne } from '~/features/territories/model/territory-kind.type'
import type { StatsAttribution } from './stats-attribution.type'
import type { TerritoryCountByType } from './territory-count-by-type.type'

export interface CoverageByType {
  kind: string
  label: string
  coverage: number
  totalCoverage: number
}

export function computeCoverageByTerritoryType(
  attributions: StatsAttribution[],
  territoryCounts: TerritoryCountByType[],
): CoverageByType[] {
  return territoryCounts.map(({ kind, count }) => {
    const row = { kind: kind.key, label: kindNameOfOne(kind) }
    if (count === 0) return { ...row, coverage: 0, totalCoverage: 0 }

    const typeAttributions = attributions.filter(a => a.territoryKind === kind.key)

    // Coverage: attributions per hundred territories.
    const coverage = (typeAttributions.length / count) * 100

    // Full coverage: distinct territories worked, per hundred territories.
    const touchedTerritories = new Set(typeAttributions.map(a => a.territoryId))
    const totalCoverage = (touchedTerritories.size / count) * 100

    return {
      ...row,
      coverage: Math.round(coverage * 100) / 100,
      totalCoverage: Math.round(totalCoverage * 100) / 100,
    }
  })
}
