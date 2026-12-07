import { type TransactionClient, unscopedDb } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'
import { matchTotpStep } from './totp.server'
import { decryptSecret } from './totp-encryption.server'

/**
 * Login-path TOTP verification, and the proof of the current code that the Security page asks for before a second-step
 * change. Runs before authentication (no tenant scope), so it uses `unscopedDb` keyed on the account id. Returns false
 * unless the account is active, enrolled (`twoFactorEnabledAt` set), the code is valid and its time step is not spent.
 * A correct code spends its step (see acceptTotpStep), so the same code is refused from then on. Never returns or logs
 * the decrypted secret.
 */
export async function verifyTwoFactorChallenge(userId: number, code: string): Promise<boolean> {
  const account = await unscopedDb.userAccount.findFirst({
    where: { id: userId },
    select: { twoFactorSecret: true, twoFactorEnabledAt: true, active: true },
  })

  if (!account?.active || !account.twoFactorEnabledAt || !account.twoFactorSecret) {
    return false
  }

  let secret: string
  try {
    secret = decryptSecret(account.twoFactorSecret)
  } catch (error) {
    // The stored seed can't be decrypted by any configured secret — most likely a rotated-out
    // UNITAE_SESSION_SECRET (previous entry dropped too early) or a corrupted column. Fail the
    // challenge cleanly so the user gets the friendly invalid-code path instead of a 500, and log
    // it so the operator can diagnose (the seed itself is never logged).
    logger.error(
      `verifyTwoFactorChallenge: cannot decrypt stored TOTP secret for user ${userId} — likely a rotated-out UNITAE_SESSION_SECRET or a corrupted column`,
      error,
    )
    return false
  }

  const step = matchTotpStep(secret, code)
  return step !== null && (await acceptTotpStep(unscopedDb, userId, step))
}

/**
 * Accepts a code's time step for the account, once: a step already accepted, or an earlier one, is refused, so a
 * code seen in transit cannot be spent a second time inside its window. One conditional update, so two requests
 * with the same code cannot both pass.
 */
export async function acceptTotpStep(db: TransactionClient, userId: number, step: number): Promise<boolean> {
  const spent = await db.userAccount.updateMany({
    where: { id: userId, OR: [{ twoFactorLastStep: null }, { twoFactorLastStep: { lt: step } }] },
    data: { twoFactorLastStep: step },
  })
  if (spent.count === 1) return true
  logger.warn('TOTP step already used', { userId, step })
  return false
}
