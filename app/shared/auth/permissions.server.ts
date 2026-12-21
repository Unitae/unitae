import type { Prisma } from '~/database/generated/client'
import { ConflictError } from '~/shared/errors/app-error.server'
import { type TransactionClient, unscopedDb } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'

// A permission reaches a UserAccount through two independent paths:
//   1. Account-bound role — UserRoleAssignment → Role → RolePermission
//   2. Member-bound role — MemberRoleAssignment → Role → RolePermission, via UserAccount.member
//
// There is no third path. The direct CongregationUserPermission edge was
// migrated into auto-created roles and dropped in #149, so a role is now the
// only thing that can carry a permission — which is what makes the settings
// role screens the single place access is granted.
//
// The rule lives in the builders below, one per query direction. Every
// permission/role-membership resolver in the app must go through them.

function rolesAssignedToAccount(userId: number): Prisma.RoleWhereInput {
  return {
    OR: [{ members: { some: { userId } } }, { memberAssignments: { some: { member: { account: { id: userId } } } } }],
  }
}

/** Accounts holding `permissionKey` through a role; with `exceptRoleId`, through any role but that one. */
function accountsWithPermissionFilter(permissionKey: Permission, exceptRoleId?: number): Prisma.UserAccountWhereInput {
  const role: Prisma.RoleWhereInput = {
    ...(exceptRoleId != null ? { id: { not: exceptRoleId } } : {}),
    permissions: { some: { permission: { key: permissionKey } } },
  }
  return {
    OR: [{ roleAssignments: { some: { role } } }, { member: { roleAssignments: { some: { role } } } }],
  }
}

function membersWithAnyRoleFilter(roleIds: number[]): Prisma.MemberWhereInput {
  return {
    leftAt: null,
    anonymizedAt: null,
    OR: [
      { roleAssignments: { some: { roleId: { in: roleIds } } } },
      { account: { roleAssignments: { some: { roleId: { in: roleIds } } } } },
    ],
  }
}

// WHERE fragment for UserAccount queries that resolve notification
// recipients. Excludes deactivated accounts, accounts whose linked Member
// has left the congregation, and accounts whose linked Member has been
// anonymized. Admin-only accounts (memberId: null) pass through — they are
// still valid notification targets.
//
// Compose via spread for simple constraints:
//   where: { id, congregationId, ...notificationRecipientFilter }
// Or via AND when the caller already has an OR clause (permission fan-out):
//   where: { congregationId, AND: [accountsWithPermissionFilter(x), notificationRecipientFilter] }
//
// This filter is *specifically* about notification delivery. Governance
// checks (last-admin protection, role membership) intentionally do NOT use
// it — a left member's account can still count against admin depletion.
export const notificationRecipientFilter: Prisma.UserAccountWhereInput = {
  active: true,
  OR: [{ memberId: null }, { member: { leftAt: null, anonymizedAt: null } }],
}

type DbClient = TransactionClient | typeof unscopedDb

/** Raised when a change would leave the congregation without an administrator. */
export class LastAdminError extends ConflictError {
  constructor() {
    super('Cannot remove the last admin from the congregation.')
  }
}

export async function resolveEffectivePermissions(userId: number, congregationId: number): Promise<Set<Permission>> {
  const viaRoles = await unscopedDb.rolePermission.findMany({
    where: { congregationId, role: rolesAssignedToAccount(userId) },
    select: { permission: { select: { key: true } } },
  })

  const granted = new Set(viaRoles.map(row => row.permission.key as Permission))

  // Admin implies every permission. Without this expansion, `permissions.has(Permission.X)`
  // returns false for admins on non-admin features — admins would lose UI access everywhere.
  if (granted.has(Permission.CanDoAnything)) return new Set(Object.values(Permission))

  return granted
}

export async function resolveEffectiveRoleIds(db: DbClient, userId: number, congregationId: number): Promise<number[]> {
  const rows = await db.role.findMany({
    where: { congregationId, ...rolesAssignedToAccount(userId) },
    select: { id: true },
  })
  return [...new Set(rows.map(r => r.id))]
}

export interface AccountWithPermission {
  id: number
  email: string
  firstname: string | null
  active: boolean
  // The language the account chose for itself (null = its congregation's): what it is emailed in.
  locale: string | null
  member: { firstname: string | null } | null
}

export async function findAccountsWithPermission(
  db: DbClient,
  congregationId: number,
  permissionKey: Permission,
): Promise<AccountWithPermission[]> {
  return db.userAccount.findMany({
    where: { congregationId, ...accountsWithPermissionFilter(permissionKey) },
    select: {
      id: true,
      email: true,
      firstname: true,
      active: true,
      locale: true,
      member: { select: { firstname: true } },
    },
  })
}

// Notification-delivery variant of findAccountsWithPermission: additionally
// gates recipients through notificationRecipientFilter so left / anonymized /
// deactivated recipients are excluded. Use this for role-fanout notification
// delivery; use findAccountsWithPermission for governance (last-admin,
// permission introspection) where the broader set is intentional.
export function findNotificationRecipientsWithPermission(
  db: DbClient,
  congregationId: number,
  permissionKey: Permission,
): Promise<AccountWithPermission[]> {
  return db.userAccount.findMany({
    where: {
      congregationId,
      AND: [accountsWithPermissionFilter(permissionKey), notificationRecipientFilter],
    },
    select: {
      id: true,
      email: true,
      firstname: true,
      active: true,
      locale: true,
      member: { select: { firstname: true } },
    },
  })
}

/**
 * Whether role fan-out notifications keyed on `permissionKey` reach this account: the same filter as
 * `findNotificationRecipientsWithPermission`, for one account. A permission held only through admin's
 * can-do-anything does not count, exactly as in delivery.
 */
export async function receivesRoleNotifications(
  db: DbClient,
  accountId: number,
  congregationId: number,
  permissionKey: Permission,
): Promise<boolean> {
  const account = await db.userAccount.findFirst({
    where: {
      id: accountId,
      congregationId,
      AND: [accountsWithPermissionFilter(permissionKey), notificationRecipientFilter],
    },
    select: { id: true },
  })
  return account != null
}

export async function findMembersWithAnyRole(
  db: DbClient,
  roleIds: number[],
  congregationId: number,
): Promise<number[]> {
  if (roleIds.length === 0) return []
  const rows = await db.member.findMany({
    where: { congregationId, ...membersWithAnyRoleFilter(roleIds) },
    select: { id: true },
  })
  return rows.map(r => r.id)
}

/**
 * Guard a destructive operation that may strip Admin from `accountId`. Throws
 * `ConflictError` if `accountId` is the last admin in the congregation. Skips
 * the check when the target isn't an admin — non-admin deletions don't shrink
 * the admin pool.
 *
 * Call this from delete-account, anonymize-account, and any path that may
 * remove `Permission.CanDoAnything` from a user (`updateAccount`, custom-role replace).
 */
/** Whether the account holds can-do-anything in the congregation, through any of its roles. */
export async function isAccountAdmin(accountId: number, congregationId: number): Promise<boolean> {
  const admins = await findAccountsWithPermission(unscopedDb, congregationId, Permission.CanDoAnything)
  return admins.some(a => a.id === accountId)
}

/**
 * Refuses taking the account's access away when it is the congregation's last administrator. A caller removing several
 * in one transaction passes it, so that each check sees the ones already gone.
 */
export async function requireNotLastAdmin(
  accountId: number,
  congregationId: number,
  db: DbClient = unscopedDb,
): Promise<void> {
  const admins = await findAccountsWithPermission(db, congregationId, Permission.CanDoAnything)
  const isAdmin = admins.some(a => a.id === accountId)
  if (!isAdmin) return

  const remaining = admins.filter(a => a.id !== accountId).length
  if (remaining === 0) throw new LastAdminError()
}

/**
 * Guard taking can-do-anything off a role: throws `ConflictError` when no account would hold it through another role,
 * which would leave the congregation without an administrator.
 */
export async function requireAdminsRemainWithoutRole(roleId: number, congregationId: number): Promise<void> {
  const remaining = await unscopedDb.userAccount.count({
    where: { congregationId, ...accountsWithPermissionFilter(Permission.CanDoAnything, roleId) },
  })
  if (remaining === 0) throw new LastAdminError()
}
