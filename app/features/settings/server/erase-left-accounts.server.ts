import { requireNotLastAdmin } from '~/shared/auth/permissions.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import type { AccountId } from '~/shared/types/branded'
import { eraseAccountData, scrubAccount } from './erase-account-data.server'

const logger = createLogger('anonymize-retention')

export interface LeftAccountsResult {
  /** Accounts anonymised, their record being so already. */
  erased: number
  /** Accounts left as they are, tried again the next night: the last administrator's, or one that failed. */
  skipped: number
  /** Accounts anonymised earlier that still held data of their own. */
  cleaned: number
}

/**
 * The accounts' half of the retention sweep, run once the records are anonymised: the account of every anonymised record
 * goes too. It looks for the state rather than for what the sweep just did, so an account an earlier night missed is
 * found again. The congregation's last administrator keeps their account until there is another.
 *
 * Each account runs in a savepoint, one after the other: one that fails undoes only itself. A savepoint lost (the
 * transaction aborted) goes through. `actorId = 0` stands for the system.
 */
export async function eraseLeftAccounts(
  db: TransactionClient,
  congregationId: number,
  actorId: number,
): Promise<LeftAccountsResult> {
  const left = await db.userAccount.findMany({
    where: { congregationId, anonymizedAt: null, member: { anonymizedAt: { not: null } } },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  let erased = 0
  for (const { id } of left) {
    const done = await attempt(db, congregationId, id, async () => {
      // Read in this transaction: two administrators who both left must not each count on the other.
      await requireNotLastAdmin(id, congregationId, db)
      await scrubAccount(db, id as AccountId, congregationId, actorId)
    })
    if (!done) continue
    erased++
    audit({
      action: AuditAction.UserAnonymized,
      congregationId,
      actorId,
      entityType: 'UserAccount',
      entityId: id,
    })
  }

  const incomplete = await db.userAccount.findMany({
    where: {
      congregationId,
      anonymizedAt: { not: null },
      OR: [
        { twoFactorSecret: { not: null } },
        { passwordResetTokens: { some: {} } },
        { emailVerificationTokens: { some: {} } },
        { calendarFeedTokens: { some: {} } },
        { pushDevices: { some: {} } },
        { inboxNotifications: { some: {} } },
        { notificationPreferences: { some: {} } },
        { consentRecords: { some: { OR: [{ ipAddress: { not: null } }, { withdrawnAt: null }] } } },
      ],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  let cleaned = 0
  for (const { id } of incomplete) {
    if (await attempt(db, congregationId, id, () => eraseAccountData(db, id as AccountId, congregationId))) cleaned++
  }

  return { erased, skipped: left.length + incomplete.length - erased - cleaned, cleaned }
}

async function attempt(
  db: TransactionClient,
  congregationId: number,
  accountId: number,
  step: () => Promise<void>,
): Promise<boolean> {
  try {
    await inSavepoint(db, step)
    return true
  } catch (error) {
    if (error instanceof SavepointLostError) throw error
    logger.warn('Account of an anonymised record not erased', {
      congregationId,
      accountId,
      reason: error instanceof Error ? error.message : String(error),
    })
    return false
  }
}
