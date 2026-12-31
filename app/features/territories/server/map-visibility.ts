import type { Prisma } from '~/database/generated/client'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { type KindKey, kindGround, TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { stripDiacritics } from '~/shared/utils/strip-diacritics'

/**
 * Which entrances appear on the territory edit map, as a Prisma `where` fragment.
 *
 * Visible when *either* branch holds:
 *   1. the entrance already belongs to this territory (own bypass), or
 *   2. at least one of its buildings has a prospection date **and**, for
 *      residential territories only (Classical / Phone), the content-present
 *      clause holds. Businesses and the congregation's own types have
 *      no content clause: prospection alone is sufficient.
 *
 * Content-present matrix (residential only):
 *   Phone     ON  → phones > 0
 *   Classical ON  → homes  > 0
 *   Classical OFF → homes  > 0 OR phones > 0
 *
 * Digicode fallback: residential entrances with `homes = null` **and** an
 * access of type `Code` remain visible under any tightened rule. Entry was
 * blocked by the code, so the count is "unknown, not empty".
 */

export type MapVisibilityContext = { phoneTypeActive: boolean }

const digicodeUnknown: Prisma.BuildingEntranceWhereInput = {
  AND: [{ homes: null }, { accesses: { some: { type: TerritoryAccess.Code } } }],
}

/**
 * The entrances the territories of a type are made from, whatever their state: homes, businesses, or the entrance the
 * survey keeps for the type. None for a type made by zone that has no entrance to survey.
 */
export function entrancesOfKind(kind: KindKey): Prisma.BuildingEntranceWhereInput {
  switch (kindGround(kind)) {
    case 'homes':
    case 'phones':
      return { kind: EntranceKind.Residential }
    case 'businesses':
      return { kind: EntranceKind.Commerce }
    case 'own':
      return { territoryKind: { key: kind } }
  }
}

export function contentPresentClause(
  kind: KindKey,
  { phoneTypeActive }: MapVisibilityContext,
): Prisma.BuildingEntranceWhereInput | null {
  if (kind === TerritoryKindKey.Phone) return { OR: [{ phones: { gt: 0 } }, digicodeUnknown] }
  if (kind !== TerritoryKindKey.Classical) return null
  return phoneTypeActive
    ? { OR: [{ homes: { gt: 0 } }, digicodeUnknown] }
    : { OR: [{ homes: { gt: 0 } }, { phones: { gt: 0 } }, digicodeUnknown] }
}

export function mapVisibleWhere(
  territoryType: KindKey,
  /** The territory being edited, whose own entrances always show; `null` while it is being created. */
  territoryId: number | null,
  ctx: MapVisibilityContext,
): Prisma.BuildingEntranceWhereInput {
  const contentClause = contentPresentClause(territoryType, ctx)
  const prospectedBranch: Prisma.BuildingEntranceWhereInput =
    contentClause == null
      ? { buildings: { some: { prospectionDate: { not: null } } } }
      : {
          AND: [{ buildings: { some: { prospectionDate: { not: null } } } }, contentClause],
        }

  if (territoryId == null) return prospectedBranch
  return {
    OR: [{ territories: { some: { id: territoryId } } }, prospectedBranch],
  }
}

/**
 * Which entrances appear on the map of a territory made by zone: its own, and those a zone of the type would take. Any
 * other would look free and never enter.
 */
export function zoneMapWhere(
  kind: KindKey,
  territoryId: number | null,
  ctx: MapVisibilityContext,
): Prisma.BuildingEntranceWhereInput {
  const own = territoryId == null ? [] : [{ territories: { some: { id: territoryId } } }]
  return { OR: [...own, { AND: fitsKindClauses(kind, ctx) }] }
}

/**
 * Which entrances appear on the split-tool create map, as a Prisma `where` fragment.
 *
 * Only entrances that:
 *   1. are not already attached to a territory of the same kind, AND
 *   2. sit under at least one active building with a prospection date, AND
 *   3. satisfy the kind-specific access filter (mirrors what each split-tool
 *      tab loader has always used):
 *        Classical  → intercom, doorbell, or code
 *                     (with phoneTypeActive: code entrances must be open early)
 *        Phone      → phones > 0, or a code-locked entrance still locked in the morning
 *        any other  → no access filter
 */
export function availableForCreateWhere(kind: KindKey, ctx: MapVisibilityContext): Prisma.BuildingEntranceWhereInput {
  return { AND: [{ territories: { none: { kind: { key: kind } } } }, ...fitsKindClauses(kind, ctx)] }
}

/**
 * What an entrance needs to belong to a territory of a kind, on one already or not: conditions 2 and 3 of
 * `availableForCreateWhere`. The caller also filters on what the type is made from (`entrancesOfKind`). A zone
 * takes every entrance inside it that passes both.
 */
export function fitsKindClauses(kind: KindKey, ctx: MapVisibilityContext): Prisma.BuildingEntranceWhereInput[] {
  const prospectedAndActive: Prisma.BuildingEntranceWhereInput = {
    buildings: { some: { active: true, prospectionDate: { not: null } } },
  }
  const access = accessClauseForCreate(kind, ctx)

  return [prospectedAndActive, ...(access != null ? [access] : [])]
}

function accessClauseForCreate(
  kind: KindKey,
  { phoneTypeActive }: MapVisibilityContext,
): Prisma.BuildingEntranceWhereInput | null {
  if (kind === TerritoryKindKey.Phone) {
    return { OR: [{ phones: { gt: 0 } }, { access: TerritoryAccess.Code, isOpenEarly: false }] }
  }
  if (kind !== TerritoryKindKey.Classical) return null
  return {
    OR: [
      { access: TerritoryAccess.Intercom },
      { access: TerritoryAccess.Doorbell },
      phoneTypeActive ? { access: TerritoryAccess.Code, isOpenEarly: true } : { access: TerritoryAccess.Code },
    ],
  }
}

/** The split tool's filters: who works on which postcode, way in or street. Empty values filter nothing. */
export interface FreeEntranceFilters {
  zip?: string | null
  access?: number | null
  street?: string | null
}

/**
 * The split tool's filters as a `where` fragment on entrances, to AND with `availableForCreateWhere`: they decide the
 * free entrances the map shows and the counts beside the type, so several people can split at once, each a part.
 */
export function freeEntranceFilterWhere({
  zip,
  access,
  street,
}: FreeEntranceFilters): Prisma.BuildingEntranceWhereInput {
  const conditions: Prisma.BuildingEntranceWhereInput[] = []
  if (zip) conditions.push({ buildings: { some: { zip } } })
  if (access != null) conditions.push({ OR: [{ access }, { accesses: { some: { type: access } } }] })
  const streetText = street?.trim() ?? ''
  if (streetText !== '')
    conditions.push({ buildings: { some: { streetNormalized: { contains: stripDiacritics(streetText) } } } })
  return conditions.length > 0 ? { AND: conditions } : {}
}
