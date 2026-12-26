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
  const where = {
    token: hashToken(token),
    expiresAt: { gt: new Date() },
    user: { active: true, emailVerifiedAt: null },
  }

  return db.$transaction(async tx => {
    const verificationToken = await tx.emailVerificationToken.findFirst({ where, select: { id: true, userId: true } })
    if (verificationToken == null) return false

    // The account's row decides the race: a second transaction waits on it, then finds the address verified. The
    // token is looked for again in the same statement: revoking the sessions may have deleted it meanwhile.
    const { count } = await tx.userAccount.updateMany({
      where: {
        id: verificationToken.userId,
        active: true,
        emailVerifiedAt: null,
        emailVerificationTokens: { some: { id: verificationToken.id } },
      },
      data: { emailVerifiedAt: new Date() },
    })
    return count === 1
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
