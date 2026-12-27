import crypto from 'node:crypto'
import { hashToken } from '~/shared/auth/crypto.server'
import { unscopedDb as db } from '~/shared/infra/db.server'

const TOKEN_EXPIRY_HOURS = 24

export async function createEmailVerificationToken(userId: number): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url')
  const expiresAt = new Date()
  expiresAt.setHours(expiresAt.getHours() + TOKEN_EXPIRY_HOURS)

  await db.emailVerificationToken.deleteMany({ where: { userId } })

  await db.emailVerificationToken.create({
    // Store only the hash — the raw token is emailed to the user, never persisted.
    data: { token: hashToken(token), userId, expiresAt },
  })

  return token
}

/** Forgets a link that never reached the person, so that the wait before another one does not run from it. */
export async function discardEmailVerificationToken(token: string): Promise<void> {
  await db.emailVerificationToken.deleteMany({ where: { token: hashToken(token) } })
}

export async function verifyEmailVerificationToken(token: string) {
  const verificationToken = await db.emailVerificationToken.findUnique({
    where: { token: hashToken(token) },
    include: { user: true },
  })

  if (verificationToken == null) return null
  if (verificationToken.expiresAt < new Date()) {
    await db.emailVerificationToken.delete({ where: { id: verificationToken.id } })
    return null
  }

  return verificationToken.user
}

/**
 * Marks the address of the token's account as verified. Returns whether this call is the one that did it:
 * the caller signs the person in on that answer, so a link signs in once, and of two simultaneous presses
 * only one gets `true`. An expired token or a deactivated account gets `false`, and so does an address
 * already verified: a password reset verifies it too, and must end every older link.
 *
 * The verified address is what spends the link. The token stays until it expires, so that a second press
 * can be told the address is confirmed; changing the address deletes it (`updateAccount`).
 */
export function consumeEmailVerificationToken(token: string): Promise<boolean> {
  const tokenHash = hashToken(token)

  return db.$transaction(async tx => {
    const link = await tx.emailVerificationToken.findUnique({ where: { token: tokenHash }, select: { userId: true } })
    if (link == null) return false

    // The account's row decides every race, so it is locked before the link is read again: revoking the sessions and
    // changing the address lock it too, then delete the link. A read made before the lock could still see that link.
    await tx.$queryRaw`SELECT "id" FROM "UserAccount" WHERE "id" = ${link.userId} FOR UPDATE`
    const usable = await tx.emailVerificationToken.findFirst({
      where: { token: tokenHash, expiresAt: { gt: new Date() }, user: { active: true, emailVerifiedAt: null } },
      select: { userId: true },
    })
    if (usable == null) return false

    await tx.userAccount.update({ where: { id: usable.userId }, data: { emailVerifiedAt: new Date() } })
    return true
  })
}

export async function isEmailVerified(userId: number): Promise<boolean> {
  const account = await db.userAccount.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } })
  return account?.emailVerifiedAt != null
}

export function getLatestVerificationToken(userId: number) {
  return db.emailVerificationToken.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  })
}
