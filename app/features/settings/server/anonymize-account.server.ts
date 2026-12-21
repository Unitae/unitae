import { requireNotLastAdmin } from '~/shared/auth/permissions.server'
import { assertMayActOnAccount } from '~/shared/domain/account-protection.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { ActorPermissions } from '~/shared/domain/role-grant-limits.server'
import { ConflictError, NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { AccountId } from '~/shared/types/branded'
import { scrubAccount } from './erase-account-data.server'

/**
 * Anonymize a UserAccount at someone's request: checks they may, then empties the account (`scrubAccount`: e-mail, name,
 * password, second factor, roles, tokens, devices, notices) and marks it inactive.
 *
 * The optional 1:1 link to a `Member` is preserved — call `anonymizeMember`
 * separately to scrub the person side. This split lets admins anonymize an
 * account that has no Member (CO / external admin) without touching member
 * tables, and vice versa.
 */
export async function anonymizeAccount(
  db: TransactionClient,
  accountId: AccountId,
  congregationId: number,
  actorId: number,
  actorPermissions: ActorPermissions,
): Promise<void> {
  const account = await db.userAccount.findFirst({
    where: { id: accountId, congregationId },
    select: { id: true, anonymizedAt: true },
  })

  if (!account) throw new NotFoundError('UserAccount')
  if (account.anonymizedAt) throw new ConflictError('Account already anonymized')

  // Nobody anonymises their own account; an administrator's is handled by administrators only.
  await assertMayActOnAccount({ accountId, actorId, congregationId, actorPermissions, action: 'anonymise' })
  await requireNotLastAdmin(accountId, congregationId)

  await scrubAccount(db, accountId, congregationId, actorId)

  audit({
    action: AuditAction.UserAnonymized,
    congregationId,
    actorId,
    entityType: 'UserAccount',
    entityId: accountId,
  })
}
