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
 * Burns the token and marks its account's address as verified. Returns whether this call is the one
 * that did it: the caller signs the person in on that answer, so of two simultaneous presses only
 * one may get `true`. An expired token or a deactivated account gets `false`, and so does an address
 * already verified: a password reset verifies it too, and must end every older link.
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

    // The row's deletion decides the race: a second transaction waits on it, then finds nothing left to delete.
    const { count } = await tx.emailVerificationToken.deleteMany({ where: { id: verificationToken.id } })
    if (count === 0) return false

    await tx.userAccount.update({
      where: { id: verificationToken.userId },
      data: { emailVerifiedAt: new Date() },
    })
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
