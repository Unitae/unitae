import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Disables TOTP for an account: clears the secret, the enabled flag and the spent step, and ends every session of
 * the account (the epoch bump), so each device signs in again. Shared by the user's own disable flow and the
 * admin reset flow. Safe to repeat: a second call only ends the sessions again.
 */
export async function disableTwoFactor(db: TransactionClient, userId: number): Promise<void> {
  await db.userAccount.update({
    where: { id: userId },
    data: { twoFactorSecret: null, twoFactorEnabledAt: null, twoFactorLastStep: null, sessionEpoch: { increment: 1 } },
  })
}
