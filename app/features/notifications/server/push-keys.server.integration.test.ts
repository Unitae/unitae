import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

const adapter = new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 })
const testDb = new PrismaClient({ adapter })

const { pushKeys, forgetPushKeys } = await import('./push-keys.server')

beforeEach(async () => {
  forgetPushKeys()
  await testDb.pushKey.deleteMany({})
})

afterEach(() => {
  vi.unstubAllEnvs()
})

afterAll(async () => {
  await testDb.pushKey.deleteMany({})
  await testDb.$disconnect()
})

describe('the instance’s push keys', () => {
  it('are made once, then read back, their private half never stored in clear', async () => {
    const first = await pushKeys(testDb)
    forgetPushKeys()
    const again = await pushKeys(testDb)

    expect(again).toEqual(first)
    const row = await testDb.pushKey.findUniqueOrThrow({ where: { name: 'vapid' } })
    expect(row.publicKey).toBe(first.publicKey)
    expect(row.privateKey).not.toContain(first.privateKey)
  })

  it('are made once when two processes ask at the same moment', async () => {
    const first = pushKeys(testDb)
    forgetPushKeys()
    const [one, two] = await Promise.all([first, pushKeys(testDb)])

    expect(one).toEqual(two)
    expect(await testDb.pushKey.count()).toBe(1)
  })

  it('are those the environment gives, when it gives both', async () => {
    vi.stubEnv('UNITAE_PUSH_PUBLIC_KEY', 'BPublicFromEnv')
    vi.stubEnv('UNITAE_PUSH_PRIVATE_KEY', 'privateFromEnv')

    expect(await pushKeys(testDb)).toEqual({ publicKey: 'BPublicFromEnv', privateKey: 'privateFromEnv' })
    expect(await testDb.pushKey.count()).toBe(0)
  })
})
