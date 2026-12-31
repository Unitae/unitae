import { EntranceKind as StoredEntranceKind } from '~/database/generated/enums'
import * as m from '~/i18n/paraglide/messages'
import { kindNameOfOne, type TerritoryKindRef } from './territory-kind.type'

/**
 * Homes or businesses. Any other entrance is the one of a type of the congregation: `territoryKindId` tells which, and
 * its stored `kind` means nothing.
 */
export const EntranceKind = {
  // biome-ignore-start lint/style/useNamingConvention: the client's names
  Residential: StoredEntranceKind.Residential,
  Commerce: StoredEntranceKind.Commerce,
  // biome-ignore-end lint/style/useNamingConvention: the client's names
} as const
export type EntranceKind = (typeof EntranceKind)[keyof typeof EntranceKind]

const ENTRANCE_NAMES: Record<string, () => string> = {
  // biome-ignore-start lint/style/useNamingConvention: the stored keys
  Hotel: m.entrance_kind_hotel,
  Univ: m.entrance_kind_campus,
  Laundromat: m.entrance_kind_laundromat,
  // biome-ignore-end lint/style/useNamingConvention: the stored keys
}

/** A type of the congregation, as the survey names it. */
export interface SurveyedKind extends TerritoryKindRef {
  entranceName: string | null
}

/** What the survey calls the entrance of a type of the congregation: the name it chose, else the type's own. */
export function surveyedEntranceName(kind: SurveyedKind): string {
  return kind.entranceName ?? ENTRANCE_NAMES[kind.key]?.() ?? kindNameOfOne(kind)
}
