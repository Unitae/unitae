import { inKindOrder } from '~/features/territories/model/territory-kind'
import type { KindKey } from '~/features/territories/model/territory-kind.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { TerritoryCountByType } from './territory-count-by-type.type'
import { kindRefSelect } from './territory-kinds.queries'

export type { TerritoryCountByType } from './territory-count-by-type.type'
export { getTotalTerritoryCount } from './territory-count-by-type.type'

export async function fetchTerritoryCounts(
  db: TransactionClient,
  congregationId: number,
  territoryKinds?: KindKey[],
): Promise<TerritoryCountByType[]> {
  const kinds = await db.territoryKind.findMany({
    where: {
      congregationId,
      ...(territoryKinds != null && territoryKinds.length > 0 ? { key: { in: territoryKinds } } : {}),
      territories: { some: { congregationId } },
    },
    // biome-ignore lint/style/useNamingConvention: Prisma aggregation key
    select: { id: true, ...kindRefSelect, _count: { select: { territories: true } } },
  })

  return inKindOrder(kinds).map(({ key, name, _count }) => ({ kind: { key, name }, count: _count.territories }))
}

// Counts territories that existed at or before `cutoff`. Used as the
// YoY denominator for the previous theocratic year — counting the
// territories that already existed by that year's end avoids inflating
// the denominator with territories created after.
export function countTerritoriesExistingBefore(
  db: TransactionClient,
  congregationId: number,
  cutoff: Date,
  territoryKinds?: KindKey[],
): Promise<number> {
  return db.territory.count({
    where: {
      congregationId,
      createdAt: { lte: cutoff },
      ...(territoryKinds != null && territoryKinds.length > 0 ? { kind: { key: { in: territoryKinds } } } : {}),
    },
  })
}
