import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { KindModes } from './zone-membership.server'

/**
 * The keys of the built-in territory kinds, as stored in `TerritoryKind.key`.
 *
 * `Object.values(TerritoryKindKey)` yields the enum *member names* ('Classical',
 * 'Univ', …), not the `@map` strings the column stores ('doors-to-doors',
 * 'campus', …). Storing the member name is deliberate: it is what the Prisma
 * client surfaces as `Territory.type`, so a caller can look a kind up by
 * `territory.type` with no translation table. The two must stay in step until
 * territories move onto the FK.
 */
export const BUILT_IN_TERRITORY_KIND_KEYS = Object.values(TerritoryKindKey)

/**
 * Idempotent per-congregation seeding of the built-in kinds, mirroring
 * `seedBuiltInRoles`. Existing congregations were seeded by the migration that
 * created the table; this covers congregations created afterwards.
 *
 * Built-ins carry no `name` — the label comes from i18n, as it does for Role.
 */
export async function seedBuiltInTerritoryKinds(db: TransactionClient, congregationId: number) {
  for (const key of BUILT_IN_TERRITORY_KIND_KEYS) {
    await db.territoryKind.upsert({
      // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
      where: { key_congregationId: { key, congregationId } },
      update: { isBuiltIn: true },
      create: { key, isBuiltIn: true, congregationId },
    })
  }
}

/**
 * Writes the modes `lockKindModes` returned, in the transaction that called it. Zones and entrances stay as they are: a
 * territory made by zone keeps its list until its zone is drawn, one made by entrance keeps the entrances its zone gave
 * it. Kinds made by zone again have to follow their old zones: `followZonesEverywhere`, once everything is written.
 */
export async function setKindModes(
  db: TransactionClient,
  { congregationId, actorId, modes }: { congregationId: number; actorId: number; modes: KindModes },
): Promise<void> {
  for (const [key, mode] of Object.entries(modes)) {
    const kind = await db.territoryKind.findFirst({ where: { key, congregationId }, select: { id: true, mode: true } })
    if (kind == null) throw new NotFoundError('TerritoryKind')
    await db.territoryKind.update({
      where: { id_congregationId: { id: kind.id, congregationId } },
      data: { mode },
    })
    audit({
      action: AuditAction.TerritoryKindModeChanged,
      congregationId,
      actorId,
      entityType: 'TerritoryKind',
      entityId: kind.id,
      metadata: { key, mode: { from: kind.mode, to: mode } },
    })
  }
}

export interface DiffResult {
  added: number[]
  removed: number[]
}

function diffRoleIds(previous: number[], desired: number[]): DiffResult {
  const previousSet = new Set(previous)
  const desiredSet = new Set(desired)
  return {
    added: desired.filter(id => !previousSet.has(id)),
    removed: previous.filter(id => !desiredSet.has(id)),
  }
}

/**
 * Replace the roles a publisher must hold to be attributed a territory of this
 * kind. An empty `desiredRoleIds` clears the restriction — no rows means any
 * active publisher qualifies.
 *
 * No transaction wrapper: the caller's `withScopeFromContext` already provides one.
 */
export async function setKindAllowedRoles(
  db: TransactionClient,
  kindKey: TerritoryKindKey,
  desiredRoleIds: number[],
  congregationId: number,
  actorId: number,
): Promise<DiffResult> {
  const kind = await db.territoryKind.findFirst({
    where: { key: kindKey, congregationId },
    select: { id: true },
  })
  if (kind == null) throw new NotFoundError('TerritoryKind')

  // A foreign key does not see row-level security: a role id of another congregation would be accepted. Only the
  // congregation's own roles are kept.
  const ownRoles =
    desiredRoleIds.length === 0
      ? []
      : await db.role.findMany({ where: { id: { in: desiredRoleIds }, congregationId }, select: { id: true } })
  const own = new Set(ownRoles.map(role => role.id))
  const previous = await db.territoryKindAllowedRole.findMany({
    where: { kindId: kind.id, congregationId },
    select: { roleId: true },
  })
  const diff = diffRoleIds(
    previous.map(row => row.roleId),
    desiredRoleIds.filter(id => own.has(id)),
  )
  if (diff.added.length === 0 && diff.removed.length === 0) return diff

  if (diff.removed.length > 0) {
    await db.territoryKindAllowedRole.deleteMany({
      where: { kindId: kind.id, congregationId, roleId: { in: diff.removed } },
    })
  }
  if (diff.added.length > 0) {
    await db.territoryKindAllowedRole.createMany({
      data: diff.added.map(roleId => ({ kindId: kind.id, roleId, congregationId })),
      skipDuplicates: true,
    })
  }

  audit({
    action: AuditAction.TerritoryKindAllowedRolesChanged,
    congregationId,
    actorId,
    entityType: 'TerritoryKind',
    entityId: kind.id,
    metadata: { key: kindKey, added: diff.added, removed: diff.removed },
  })

  return diff
}
