import { randomUUID } from 'node:crypto'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { AccountId } from '~/shared/types/branded'

/**
 * Erases what belongs to an account alone: its second factor, tokens, devices, notices and preferences, and the
 * addresses it consented from. Its consents stay as proof, withdrawn, for the two years withdrawn consents are kept.
 * Safe to run again on an account already erased.
 */
export async function eraseAccountData(
  db: TransactionClient,
  accountId: AccountId,
  congregationId: number,
): Promise<void> {
  const own = { userId: accountId, congregationId }
  // The token tables have no congregationId column: they are bound to the account, which the caller has scoped.
  await db.passwordResetToken.deleteMany({ where: { userId: accountId } })
  await db.emailVerificationToken.deleteMany({ where: { userId: accountId } })
  await db.calendarFeedToken.deleteMany({ where: { userId: accountId } })
  await db.pushDevice.deleteMany({ where: own })
  await db.inboxNotification.deleteMany({ where: own })
  await db.notificationPreference.deleteMany({ where: own })

  await db.consentRecord.updateMany({ where: { ...own, ipAddress: { not: null } }, data: { ipAddress: null } })
  await db.consentRecord.updateMany({ where: { ...own, withdrawnAt: null }, data: { withdrawnAt: new Date() } })

  await db.userAccount.update({
    where: { id_congregationId: { id: accountId, congregationId } },
    data: { twoFactorSecret: null, twoFactorEnabledAt: null, twoFactorLastStep: null },
  })
}

/**
 * Anonymises an account: its e-mail, name, password, roles and own data go, and its sessions end. Checks nothing and
 * writes no audit entry: the caller has decided the account may go, and reports it once its writes are safe.
 */
export async function scrubAccount(
  db: TransactionClient,
  accountId: AccountId,
  congregationId: number,
  actorId: number,
): Promise<void> {
  await db.userAccount.update({
    where: { id_congregationId: { id: accountId, congregationId } },
    data: {
      firstname: null,
      lastname: null,
      email: `deleted-${randomUUID()}@anonymized.local`,
      password: '',
      active: false,
      anonymizedAt: new Date(),
      sessionEpoch: { increment: 1 },
    },
  })
  await eraseAccountData(db, accountId, congregationId)

  await db.userRoleAssignment.deleteMany({ where: { userId: accountId, congregationId } })
  // The row stays, so the foreign key's `onDelete: SetNull` never fires.
  await db.boardDocumentVersion.updateMany({
    where: { uploadedById: accountId, congregationId },
    data: { uploadedById: null },
  })

  await db.dataDeletionRecord.create({
    data: {
      entityType: 'UserAccount',
      entityId: accountId,
      congregationId,
      requestedBy: `admin:${actorId}`,
      completedAt: new Date(),
    },
  })
}
