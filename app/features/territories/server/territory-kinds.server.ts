import { type KindKey, TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

const BUILT_IN_KINDS = [
  { key: TerritoryKindKey.Classical, letter: 'D', durationDays: 120 },
  { key: TerritoryKindKey.Phone, letter: 'P', durationDays: 14 },
  { key: TerritoryKindKey.Commerces, letter: 'C', durationDays: 120 },
]

/**
 * Gives a congregation the types every one has, without touching those it has already. They carry no `name`: it comes
 * from the message catalogue, as a built-in role's does.
 */
export async function seedBuiltInTerritoryKinds(db: TransactionClient, congregationId: number) {
  for (const kind of BUILT_IN_KINDS) {
    await db.territoryKind.upsert({
      // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
      where: { key_congregationId: { key: kind.key, congregationId } },
      update: {},
      create: { ...kind, isBuiltIn: true, congregationId },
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
  kindKey: KindKey,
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
