import { memberAggregate } from '~/features/publishers/index.server'
import { requireNotLastAdmin } from '~/shared/auth/permissions.server'
import { assertMayActOnAccount } from '~/shared/domain/account-protection.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { ActorPermissions } from '~/shared/domain/role-grant-limits.server'
import type { TransactionClient } from '~/shared/infra/db.server'

export interface UpdateAccountParams {
  /** Absent: the name stays as it is (a linked account's is its record's, corrected from the record). */
  firstname?: string
  lastname?: string
  email: string
  active: boolean
}

/**
 * Update a UserAccount and, when linked, the bound Member's name.
 *
 * Display name (firstname/lastname) lives on Member when the account is
 * linked; on UserAccount itself for admin / circuit-overseer accounts.
 *
 * Identity only — this service grants nothing. Since #149 a permission reaches
 * an account solely through a role, so access changes go through
 * `setGivenRoles` (role-membership.server.ts), which carries its own last-admin guard.
 */
export async function updateAccount(
  db: TransactionClient,
  userId: number,
  congregationId: number,
  actorId: number,
  params: UpdateAccountParams,
  actorPermissions: ActorPermissions,
) {
  // Read the account up front: the linked member ID lets the single account update null the
  // display-name fields when a Member owns the name (saving a second round-trip), the active flag
  // feeds the deactivation guard, and the current address tells whether pending links must end.
  const existing = await db.userAccount.findUnique({
    where: { id_congregationId: { id: userId, congregationId } },
    select: { memberId: true, active: true, email: true },
  })
  const hasLinkedMember = existing?.memberId != null
  const deactivating = !params.active && existing?.active !== false
  const renaming = params.firstname !== undefined && params.lastname !== undefined

  // An admin's email and active flag decide who can sign in as an admin: an admin's call alone. And nobody switches
  // their own account off.
  await assertMayActOnAccount({
    accountId: userId,
    actorId,
    congregationId,
    actorPermissions,
    action: deactivating ? 'deactivate' : 'edit',
  })
  if (deactivating) await requireNotLastAdmin(userId, congregationId)

  const email = params.email.toLocaleLowerCase()

  await db.userAccount.update({
    where: {
      id_congregationId: { id: userId, congregationId },
    },
    data: {
      // Display name lives on Member when linked; on UserAccount otherwise.
      ...(hasLinkedMember
        ? { firstname: null, lastname: null }
        : renaming
          ? { firstname: params.firstname, lastname: params.lastname }
          : {}),
      email,
      active: params.active,
    },
  })

  // The links already sent went to the old address, and either kind lets its holder into the account.
  if (existing != null && existing.email !== email) {
    await db.emailVerificationToken.deleteMany({ where: { userId } })
    await db.passwordResetToken.deleteMany({ where: { userId } })
  }

  if (existing?.memberId != null && params.firstname !== undefined && params.lastname !== undefined) {
    await memberAggregate.updateAccountName(
      db,
      existing.memberId,
      congregationId,
      actorId,
      params.firstname,
      params.lastname,
    )
  }

  audit({
    action: AuditAction.UserUpdated,
    congregationId,
    actorId,
    entityType: 'UserAccount',
    entityId: userId,
  })
}
