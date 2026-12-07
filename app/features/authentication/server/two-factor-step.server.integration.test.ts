import { PrismaPg } from '@prisma/adapter-pg'
import { Secret, TOTP } from 'otpauth'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// Real-row checks of the two-factor step and of the session epoch that a second-step change moves. The unit tests
// mock the database; these prove the conditional update and the writes that clear or bump the row.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const { acceptTotpStep, verifyTwoFactorChallenge } = await import('./verify-two-factor-challenge.server')
const { confirmTwoFactorEnrollment } = await import('./confirm-two-factor-enrollment.server')
const { startTwoFactorEnrollment } = await import('./start-two-factor-enrollment.server')
const { disableTwoFactor } = await import('./disable-two-factor.server')
const { generateTotpSecret } = await import('./totp.server')
const { encryptSecret } = await import('./totp-encryption.server')

const ts = Date.now()
let congregationId: number

function createAccount(suffix: string, row: { twoFactorSecret?: string | null; twoFactorEnabledAt?: Date | null }) {
  return withScope(congregationId, async tx => {
    const account = await tx.userAccount.create({
      data: {
        email: `two-factor-step-${suffix}-${ts}@test.com`,
        password: 'hashed',
        active: true,
        congregationId,
        twoFactorSecret: row.twoFactorSecret ?? null,
        twoFactorEnabledAt: row.twoFactorEnabledAt ?? null,
      },
    })
    return account.id
  })
}

function readAccount(id: number) {
  return testDb.userAccount.findUniqueOrThrow({
    where: { id },
    select: { twoFactorLastStep: true, twoFactorEnabledAt: true, sessionEpoch: true },
  })
}

beforeAll(async () => {
  const congregation = await testDb.congregation.create({
    data: { name: `TwoFactorStep ${ts}`, slug: `two-factor-step-${ts}`, active: true },
  })
  congregationId = congregation.id
})

afterAll(async () => {
  await testDb.userAccount.deleteMany({ where: { congregationId } })
  await testDb.congregation.deleteMany({ where: { id: congregationId } })
  await testDb.$disconnect()
})

const accept = (id: number, step: number) => withScope(congregationId, tx => acceptTotpStep(tx, id, step))

describe('acceptTotpStep on a real account row', () => {
  it('accepts the first step, refuses the same step and an earlier one, accepts a later one', async () => {
    const id = await createAccount('order', {})

    expect(await accept(id, 100)).toBe(true)
    expect(await accept(id, 100)).toBe(false)
    expect(await accept(id, 99)).toBe(false)
    expect(await accept(id, 101)).toBe(true)
    expect((await readAccount(id)).twoFactorLastStep).toBe(101)
  })

  it('accepts exactly one of two concurrent attempts at the same step', async () => {
    const id = await createAccount('race', {})

    const results = await Promise.all([accept(id, 200), accept(id, 200)])

    expect(results.filter(Boolean)).toHaveLength(1)
  })
})

describe('a new or cleared secret forgets the spent step', () => {
  it('starting an enrolment clears the step, so the code of the same time step is accepted by the new secret', async () => {
    const id = await createAccount('restart', {})
    expect(await accept(id, 300)).toBe(true)

    await withScope(congregationId, tx => startTwoFactorEnrollment(tx, id, 'restart@test.com'))

    expect((await readAccount(id)).twoFactorLastStep).toBeNull()
    expect(await accept(id, 300)).toBe(true)
  })

  it('disabling clears the step', async () => {
    const id = await createAccount('disable', {})
    expect(await accept(id, 400)).toBe(true)

    await withScope(congregationId, tx => disableTwoFactor(tx, id))

    expect((await readAccount(id)).twoFactorLastStep).toBeNull()
  })
})

describe('turning the second step on or off moves the session epoch', () => {
  it('starting an enrolment on an enabled account ends the other sessions and disarms the gate', async () => {
    const id = await createAccount('enabled-restart', {
      twoFactorSecret: encryptSecret(generateTotpSecret()),
      twoFactorEnabledAt: new Date(),
    })
    const before = (await readAccount(id)).sessionEpoch

    await withScope(congregationId, tx => startTwoFactorEnrollment(tx, id, 'enabled-restart@test.com'))

    const after = await readAccount(id)
    expect(after.twoFactorEnabledAt).toBeNull()
    expect(after.sessionEpoch).toBe(before + 1)
  })

  it('a first enrolment leaves the epoch alone', async () => {
    const id = await createAccount('first', {})
    const before = (await readAccount(id)).sessionEpoch

    await withScope(congregationId, tx => startTwoFactorEnrollment(tx, id, 'first@test.com'))

    expect((await readAccount(id)).sessionEpoch).toBe(before)
  })

  it('confirming an enrolment spends its step, so the code that confirmed it is refused afterwards', async () => {
    const id = await createAccount('confirm', {})
    const { secret } = await withScope(congregationId, tx => startTwoFactorEnrollment(tx, id, 'confirm@test.com'))
    const code = new TOTP({ secret: Secret.fromBase32(secret) }).generate()
    const before = (await readAccount(id)).sessionEpoch

    expect(await withScope(congregationId, tx => confirmTwoFactorEnrollment(tx, id, code))).toBe(true)

    const confirmed = await readAccount(id)
    expect(confirmed.twoFactorEnabledAt).not.toBeNull()
    expect(confirmed.sessionEpoch).toBe(before + 1)
    expect(await verifyTwoFactorChallenge(id, code)).toBe(false)
  })
})
