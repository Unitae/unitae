import type {
  Building,
  BuildingAccess,
  BuildingEntrance,
  BuildingResidentialData,
  Territory,
} from '~/database/generated/client'
import type { SurveyedKind } from './entrance-kind.type'

export type DetailedBuildingEntrance = BuildingEntrance & {
  /** The type of the congregation it is surveyed for; null for homes and businesses. */
  territoryKind: SurveyedKind | null
  buildings: Building[]
  territories: Territory[]
  accesses: BuildingAccess[]
  residentialData: BuildingResidentialData[]
}

export type DetailedBuilding = Building & {
  entrances: DetailedBuildingEntrance[]
  residentialData: BuildingResidentialData | null
}
