import { Prisma } from '~/database/generated/client'
import type { SurveyedKind } from '~/features/territories/model/entrance-kind.type'
import { inKindOrder, type TerritoryKind } from '~/features/territories/model/territory-kind'
import type { KindKey, TerritoryKindRef } from '~/features/territories/model/territory-kind.type'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** What a page needs to name a type. */
export const kindRefSelect = { key: true, name: true } satisfies Prisma.TerritoryKindSelect

/** The same, and what the survey calls its entrance. */
export const surveyedKindSelect = { ...kindRefSelect, entranceName: true } satisfies Prisma.TerritoryKindSelect

const kindSelect = {
  id: true,
  key: true,
  name: true,
  letter: true,
  isBuiltIn: true,
  mode: true,
  durationDays: true,
  isSurveyed: true,
  entranceName: true,
} satisfies Prisma.TerritoryKindSelect

/** The congregation's types: the built-in ones, then its own. */
export async function listTerritoryKinds(db: TransactionClient, congregationId: number): Promise<TerritoryKind[]> {
  return inKindOrder(await db.territoryKind.findMany({ where: { congregationId }, select: kindSelect }))
}

/** The same types, as a menu names them. */
export async function listKindRefs(db: TransactionClient, congregationId: number): Promise<TerritoryKindRef[]> {
  return (await listTerritoryKinds(db, congregationId)).map(({ key, name }) => ({ key, name }))
}

/** The congregation's types that have an entrance of their own in the survey. */
export async function listSurveyedKinds(db: TransactionClient, congregationId: number): Promise<SurveyedKind[]> {
  return await db.territoryKind.findMany({
    where: { congregationId, isSurveyed: true },
    select: surveyedKindSelect,
    orderBy: { id: 'asc' },
  })
}

/** One type of the congregation; null when it has none of this key. */
export function findTerritoryKind(
  db: TransactionClient,
  congregationId: number,
  key: KindKey,
): Promise<TerritoryKind | null> {
  return db.territoryKind.findFirst({ where: { key, congregationId }, select: kindSelect })
}

export interface TerritoryKindWithRoles extends TerritoryKind {
  /** Its territories that have a zone, even one its mode doesn't use now, and those that have none. */
  zones: { drawn: number; missing: number }
  /** Its territories that a publisher has now, a campaign's pause included. */
  out: number
  /** The entrances the survey found for it. */
  surveyed: number
  /** The roles that may receive its territories; none means any publisher. */
  allowedRoleIds: number[]
}

/** Every type of the congregation, with what its settings page shows of it. */
export async function listTerritoryKindsWithRoles(
  db: TransactionClient,
  congregationId: number,
): Promise<TerritoryKindWithRoles[]> {
  const kinds = await db.territoryKind.findMany({
    where: { congregationId },
    select: {
      ...kindSelect,
      allowedRoles: { select: { roleId: true } },
      // biome-ignore lint/style/useNamingConvention: Prisma aggregation key
      _count: { select: { territories: true, entrances: true } },
    },
  })
  const drawnRows = await db.territory.groupBy({
    by: ['kindId'],
    where: { congregationId, zone: { not: Prisma.DbNull } },
    // biome-ignore lint/style/useNamingConvention: Prisma aggregation key
    _count: true,
  })
  const outRows = await db.territory.groupBy({
    by: ['kindId'],
    where: { congregationId, attributions: { some: { endDate: null } } },
    // biome-ignore lint/style/useNamingConvention: Prisma aggregation key
    _count: true,
  })
  const outOf = new Map(outRows.map(row => [row.kindId, row._count]))
  const drawnOf = new Map(drawnRows.map(row => [row.kindId, row._count]))

  return inKindOrder(kinds).map(({ allowedRoles, _count, ...kind }) => {
    const drawn = drawnOf.get(kind.id) ?? 0
    return {
      ...kind,
      zones: { drawn, missing: _count.territories - drawn },
      out: outOf.get(kind.id) ?? 0,
      surveyed: _count.entrances,
      allowedRoleIds: allowedRoles.map(row => row.roleId),
    }
  })
}

/**
 * Roles a publisher must hold to be attributed a territory of this type; none means any publisher. A type that does not
 * exist is refused: an empty answer would open it to everyone.
 */
export async function getKindAllowedRoleIds(
  db: TransactionClient,
  key: KindKey,
  congregationId: number,
): Promise<number[]> {
  const kind = await db.territoryKind.findFirst({
    where: { key, congregationId },
    select: { allowedRoles: { select: { roleId: true } } },
  })
  if (kind == null) throw new NotFoundError('TerritoryKind')

  return kind.allowedRoles.map(row => row.roleId)
}
