import type { TransactionClient } from '~/shared/infra/db.server'
import { buildOtpAuthUri, generateTotpSecret } from './totp.server'
import { encryptSecret } from './totp-encryption.server'

/**
 * Begins (or restarts) TOTP enrollment: generates a fresh secret, stores it encrypted as a PENDING enrollment
 * (`twoFactorEnabledAt` reset to null so the login gate stays disarmed until the user confirms a code), and returns
 * the plaintext secret + provisioning URI so the caller can render the QR code.
 *
 * Restarting an enabled account disarms its second step, so the write also ends its other sessions and `disarmed`
 * is returned true: the caller then tells the owner and audits it, as for turning the second step off. A first
 * enrolment (nothing enabled yet) ends nothing. The spent step is forgotten: the new secret has accepted no code.
 */
export async function startTwoFactorEnrollment(
  db: TransactionClient,
  userId: number,
  email: string,
): Promise<{ secret: string; otpauthUri: string; disarmed: boolean }> {
  const account = await db.userAccount.findFirst({
    where: { id: userId },
    select: { twoFactorEnabledAt: true },
  })
  const disarmed = account?.twoFactorEnabledAt != null
  const secret = generateTotpSecret()
  const otpauthUri = buildOtpAuthUri(email, secret)

  await db.userAccount.update({
    where: { id: userId },
    data: {
      twoFactorSecret: encryptSecret(secret),
      twoFactorEnabledAt: null,
      twoFactorLastStep: null,
      ...(disarmed ? { sessionEpoch: { increment: 1 } } : {}),
    },
  })

  return { secret, otpauthUri, disarmed }
}
