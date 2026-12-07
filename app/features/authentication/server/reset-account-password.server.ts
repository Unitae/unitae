import { hash, hashToken } from '~/shared/auth/crypto.server'
import { unscopedDb as db } from '~/shared/infra/db.server'

export async function resetAccountPassword(userId: number, password: string) {
  const account = await db.userAccount.findUnique({
    where: { id: userId },
    select: { emailVerifiedAt: true },
  })

  const hashedPassword = await hash(password)

  // The password change and the end of the account's reset links commit together: an older link
  // must never be able to reset the new password, even if the request fails halfway.
  await db.$transaction(async tx => {
    // Completing the reset proves the email recipient controls the inbox. If the
    // account was created with emailVerifiedAt = null (e.g. `link-account-to-member`
    // by an elder), stamp it now — otherwise leave the original verification date.
    await tx.userAccount.update({
      where: {
        id: userId,
      },
      data: {
        password: hashedPassword,
        // Revoke every session issued before this reset — bumping the epoch orphans
        // their cookies on the next request (see verifySession).
        sessionEpoch: { increment: 1 },
        ...(account?.emailVerifiedAt == null ? { emailVerifiedAt: new Date() } : {}),
      },
    })
    await tx.passwordResetToken.deleteMany({ where: { userId } })
  })
}

/**
 * Resets the password with a reset link, spending that link in the same transaction. The link is deleted
 * first, and the password changes only if that delete found it: of two requests with the same link, the
 * second finds nothing and resets nothing. Returns false when the link was not this account's or was spent.
 * The link's expiry is checked by the caller, not here. As in resetAccountPassword, the change revokes every
 * session issued before it and stamps an unverified account's e-mail as verified.
 */
export async function resetAccountPasswordWithToken(
  rawToken: string,
  userId: number,
  password: string,
): Promise<boolean> {
  const account = await db.userAccount.findUnique({
    where: { id: userId },
    select: { emailVerifiedAt: true },
  })

  const hashedPassword = await hash(password)

  return db.$transaction(async tx => {
    const spent = await tx.passwordResetToken.deleteMany({ where: { token: hashToken(rawToken), userId } })
    if (spent.count !== 1) return false

    await tx.userAccount.update({
      where: { id: userId },
      data: {
        password: hashedPassword,
        // Revoke every session issued before this reset (see verifySession).
        sessionEpoch: { increment: 1 },
        // Completing the reset proves the e-mail recipient controls the inbox.
        ...(account?.emailVerifiedAt == null ? { emailVerifiedAt: new Date() } : {}),
      },
    })
    await tx.passwordResetToken.deleteMany({ where: { userId } })
    return true
  })
}
