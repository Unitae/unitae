import { Prisma, type TerritoryKindMode } from '~/database/generated/client'
import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { TransactionClient } from '~/shared/infra/db.server'

export interface TerritoryKindWithRoles {
  id: number
  key: string
  name: string | null
  isBuiltIn: boolean
  mode: TerritoryKindMode
  /** Its territories that have a zone, even one its mode doesn't use now, and those that have none. */
  zones: { drawn: number; missing: number }
  allowedRoleIds: number[]
}

/**
 * Every kind of the congregation with the roles each one requires for
 * attribution. Feeds the settings page; an empty `allowedRoleIds` means the kind
 * carries no restriction.
 */
export async function listTerritoryKindsWithRoles(
  db: TransactionClient,
  congregationId: number,
): Promise<TerritoryKindWithRoles[]> {
  const kinds = await db.territoryKind.findMany({
    where: { congregationId },
    select: {
      id: true,
      key: true,
      name: true,
      isBuiltIn: true,
      mode: true,
      allowedRoles: { select: { roleId: true } },
    },
    orderBy: { id: 'asc' },
  })

  const all = await countByType(db, { congregationId })
  const drawn = await countByType(db, { congregationId, zone: { not: Prisma.DbNull } })

  return kinds.map(kind => ({
    id: kind.id,
    key: kind.key,
    name: kind.name,
    isBuiltIn: kind.isBuiltIn,
    mode: kind.mode,
    zones: { drawn: drawn.get(kind.key) ?? 0, missing: (all.get(kind.key) ?? 0) - (drawn.get(kind.key) ?? 0) },
    allowedRoleIds: kind.allowedRoles.map(row => row.roleId),
  }))
}

async function countByType(db: TransactionClient, where: Prisma.TerritoryWhereInput): Promise<Map<string, number>> {
  // biome-ignore lint/style/useNamingConvention: Prisma aggregation key
  const rows = await db.territory.groupBy({ by: ['type'], where, _count: true })
  return new Map(rows.map(row => [row.type, row._count]))
}

/**
 * Roles a publisher must hold to be attributed a territory of this kind. Empty
 * means no restriction — which is also the answer for a kind that has no row
 * yet, so a congregation that predates seeding keeps working.
 *
 * `kindKey` is the enum rather than `string` precisely because that fallback is
 * fail-open: a mistyped key would find no row and read as "unrestricted", so the
 * compiler has to be the thing that rejects it. Widen this to `string` when
 * congregations can define their own kinds, not before.
 */
export async function getKindAllowedRoleIds(
  db: TransactionClient,
  kindKey: TerritoryKindKey,
  congregationId: number,
): Promise<number[]> {
  const kind = await db.territoryKind.findFirst({
    where: { key: kindKey, congregationId },
    select: { allowedRoles: { select: { roleId: true } } },
  })
  if (kind == null) return []

  return kind.allowedRoles.map(row => row.roleId)
}
