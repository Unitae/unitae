import type { TransactionClient } from '~/shared/infra/db.server'
import { matchTotpStep } from './totp.server'
import { decryptSecret } from './totp-encryption.server'
import { acceptTotpStep } from './verify-two-factor-challenge.server'

/**
 * Confirms a pending TOTP enrollment by validating a code against the stored secret. On success, arms the login gate
 * (`twoFactorEnabledAt`), spends the code's time step, and bumps the session epoch: the account's other sessions were
 * signed in without the second step, so they end (the route signs its own session in again). Returns false, changing
 * nothing, when there is no pending secret, the code is wrong, or its time step is already spent.
 */
export async function confirmTwoFactorEnrollment(
  db: TransactionClient,
  userId: number,
  code: string,
): Promise<boolean> {
  const account = await db.userAccount.findFirst({
    where: { id: userId },
    select: { twoFactorSecret: true },
  })

  if (!account?.twoFactorSecret) return false

  const secret = decryptSecret(account.twoFactorSecret)
  const step = matchTotpStep(secret, code)
  if (step === null || !(await acceptTotpStep(db, userId, step))) return false

  // Arming the login gate ends every session of the account, the acting one included: the route signs it in again.
  await db.userAccount.update({
    where: { id: userId },
    data: { twoFactorEnabledAt: new Date(), sessionEpoch: { increment: 1 } },
  })

  return true
}
