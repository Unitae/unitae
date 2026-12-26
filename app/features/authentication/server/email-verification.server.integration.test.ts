import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashToken } from '~/shared/auth/crypto.server'
import { unscopedDb } from '~/shared/infra/db.server'
import {
  consumeEmailVerificationToken,
  createEmailVerificationToken,
  isEmailVerified,
  verifyEmailVerificationToken,
} from './email-verification.server'
import { resetAccountPassword } from './reset-account-password.server'
import { revokeAccountSessions } from './revoke-account-sessions.server'

const ts = Date.now()

let congregationId: number
let userId: number

beforeAll(async () => {
  const congregation = await unscopedDb.congregation.create({
    data: { name: `Verification ${ts}`, slug: `verification-${ts}`, active: true },
  })
  congregationId = congregation.id
  const account = await unscopedDb.userAccount.create({
    data: { email: `verification-${ts}@test.com`, password: 'hashed', active: true, congregationId },
  })
  userId = account.id
})

beforeEach(async () => {
  await unscopedDb.userAccount.update({ where: { id: userId }, data: { active: true, emailVerifiedAt: null } })
})

afterAll(async () => {
  await unscopedDb.userAccount.deleteMany({ where: { id: userId } })
  await unscopedDb.congregation.deleteMany({ where: { id: congregationId } })
  await unscopedDb.$disconnect()
})

/** A promise the test settles itself. */
function signal() {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>(settle => {
    resolve = settle
  })
  return { promise, resolve }
}

/** Until PostgreSQL has a query of this database waiting on another transaction's lock. */
async function waitForBlockedQuery() {
  await vi.waitFor(
    async () => {
      const waiting = await unscopedDb.$queryRaw<unknown[]>`
        SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
      expect(waiting.length).toBeGreaterThan(0)
    },
    { timeout: 3000, interval: 20 },
  )
}

describe('consumeEmailVerificationToken against PostgreSQL', () => {
  it('lets only one of several simultaneous presses through', async () => {
    const token = await createEmailVerificationToken(userId)

    const answers = await Promise.all(Array.from({ length: 5 }, () => consumeEmailVerificationToken(token)))

    expect(answers.filter(Boolean)).toHaveLength(1)
    expect(await isEmailVerified(userId)).toBe(true)
  })

  it('refuses a second press, and still knows whose verified address the link was for', async () => {
    const token = await createEmailVerificationToken(userId)
    await consumeEmailVerificationToken(token)

    expect(await consumeEmailVerificationToken(token)).toBe(false)
    const account = await verifyEmailVerificationToken(token)
    expect(account?.id).toBe(userId)
    expect(account?.emailVerifiedAt).not.toBeNull()
  })

  it('refuses an expired token', async () => {
    const token = await createEmailVerificationToken(userId)
    await unscopedDb.emailVerificationToken.update({
      where: { token: hashToken(token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    })

    expect(await consumeEmailVerificationToken(token)).toBe(false)
  })

  it('refuses a token once the sessions are revoked, which deletes it', async () => {
    const token = await createEmailVerificationToken(userId)
    await revokeAccountSessions(userId)

    expect(await consumeEmailVerificationToken(token)).toBe(false)
  })

  it('refuses a link pressed while its revocation is still under way', async () => {
    const token = await createEmailVerificationToken(userId)
    const accountUpdated = signal()
    const finishRevoking = signal()

    // revokeAccountSessions, held between its two steps.
    const revoking = unscopedDb.$transaction(async tx => {
      await tx.userAccount.update({ where: { id: userId }, data: { sessionEpoch: { increment: 1 } } })
      accountUpdated.resolve()
      await finishRevoking.promise
      await tx.emailVerificationToken.deleteMany({ where: { userId } })
    })
    await accountUpdated.promise
    const pressed = consumeEmailVerificationToken(token)
    await waitForBlockedQuery()
    finishRevoking.resolve()

    await revoking
    expect(await pressed).toBe(false)
    expect(await isEmailVerified(userId)).toBe(false)
  })

  it('refuses a token once a password reset verified the address', async () => {
    const token = await createEmailVerificationToken(userId)
    await resetAccountPassword(userId, 'a-new-password-1234')

    expect(await consumeEmailVerificationToken(token)).toBe(false)
  })

  it('refuses the token of a deactivated account', async () => {
    const token = await createEmailVerificationToken(userId)
    await unscopedDb.userAccount.update({ where: { id: userId }, data: { active: false } })

    expect(await consumeEmailVerificationToken(token)).toBe(false)
  })
})
