import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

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

const {
  registerPushDevice,
  removePushDevice,
  removePushEndpoint,
  removeAccountPushDevices,
  forgetPushDevice,
  endpointHash,
  MAX_PUSH_DEVICES,
} = await import('./push-devices.server')
const { pushDevicesOf, pushTargetsOf } = await import('./push-devices.queries')

const ts = Date.now()
let congregationId: number
let otherCongregationId: number
let reader: number
let colleague: number

const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'
const subscription = (n: number | string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${ts}-${n}`,
  p256dh: `p256dh-${n}`,
  auth: `auth-${n}`,
  vapidKey: 'BKey',
  userAgent: CHROME_MAC,
})
const reach = (userId = reader) => ({ congregationId, userId })

async function account(name: string): Promise<number> {
  const { id } = await withScope(congregationId, tx =>
    tx.userAccount.create({
      data: { email: `push-${name}-${ts}@test.com`, password: 'x', firstname: name, active: true, congregationId },
      select: { id: true },
    }),
  )
  return id
}

beforeAll(async () => {
  congregationId = (
    await testDb.congregation.create({ data: { name: `Push ${ts}`, slug: `push-${ts}`, active: true } })
  ).id
  otherCongregationId = (
    await testDb.congregation.create({ data: { name: `Push other ${ts}`, slug: `push-other-${ts}`, active: true } })
  ).id
  reader = await account('reader')
  colleague = await account('colleague')
})

beforeEach(async () => {
  await testDb.pushDevice.deleteMany({ where: { congregationId: { in: [congregationId, otherCongregationId] } } })
})

afterAll(async () => {
  const ids = [congregationId, otherCongregationId]
  await testDb.pushDevice.deleteMany({ where: { congregationId: { in: ids } } })
  await testDb.userAccount.deleteMany({ where: { congregationId: { in: ids } } })
  await testDb.congregation.deleteMany({ where: { id: { in: ids } } })
  await testDb.$disconnect()
})

describe('the devices that receive an account’s push notifications', () => {
  it('lists a subscribed browser, named by its browser and system, without its address', async () => {
    await withScope(congregationId, tx => registerPushDevice(tx, reach(), subscription(1), 'BKey'))

    const [device] = await withScope(congregationId, tx => pushDevicesOf(tx, reach()))

    expect(device).toMatchObject({
      browser: 'chrome',
      os: 'macos',
      endpointHash: endpointHash(subscription(1).endpoint),
    })
    expect(JSON.stringify(device)).not.toContain('fcm.googleapis.com')
  })

  // The address names the browser: another account signing in on it takes it, and the first stops receiving there.
  it('moves a browser to the account that subscribes from it last', async () => {
    await withScope(congregationId, tx => registerPushDevice(tx, reach(), subscription(2), 'BKey'))
    await withScope(congregationId, tx => registerPushDevice(tx, reach(colleague), subscription(2), 'BKey'))

    expect(await withScope(congregationId, tx => pushDevicesOf(tx, reach()))).toEqual([])
    expect(await withScope(congregationId, tx => pushTargetsOf(tx, reach(colleague)))).toHaveLength(1)
  })

  it('refuses an address that is not a push service’s', async () => {
    await expect(
      withScope(congregationId, tx =>
        registerPushDevice(tx, reach(), { ...subscription(3), endpoint: 'https://evil.example/hook' }, 'BKey'),
      ),
    ).rejects.toMatchObject({ field: 'endpoint' })
  })

  it('keeps an account’s newest devices only', async () => {
    for (let n = 0; n <= MAX_PUSH_DEVICES; n++)
      await withScope(congregationId, tx => registerPushDevice(tx, reach(), subscription(`many-${n}`), 'BKey'))

    const targets = await withScope(congregationId, tx => pushTargetsOf(tx, reach()))

    expect(targets).toHaveLength(MAX_PUSH_DEVICES)
    expect(targets.map(target => target.endpoint)).not.toContain(subscription('many-0').endpoint)
  })

  it('removes the reader’s own device only, all of them on demand, and one its push service forgot', async () => {
    await withScope(congregationId, async tx => {
      await registerPushDevice(tx, reach(), subscription(4), 'BKey')
      await registerPushDevice(tx, reach(), subscription(5), 'BKey')
      await registerPushDevice(tx, reach(colleague), subscription(6), 'BKey')
    })
    const [colleagues] = await withScope(congregationId, tx => pushDevicesOf(tx, reach(colleague)))
    const mine = await withScope(congregationId, tx => pushDevicesOf(tx, reach()))

    await withScope(congregationId, async tx => {
      await removePushDevice(tx, reach(), colleagues?.id ?? 0)
      await removePushDevice(tx, reach(), mine[0]?.id ?? 0)
    })
    expect(await withScope(congregationId, tx => pushDevicesOf(tx, reach()))).toHaveLength(1)
    expect(await withScope(congregationId, tx => pushDevicesOf(tx, reach(colleague)))).toHaveLength(1)

    await withScope(congregationId, tx => removeAccountPushDevices(tx, reach()))
    expect(await withScope(congregationId, tx => pushDevicesOf(tx, reach()))).toEqual([])

    await forgetPushDevice(testDb, { id: colleagues?.id ?? 0, congregationId })
    expect(await withScope(congregationId, tx => pushDevicesOf(tx, reach(colleague)))).toEqual([])
  })

  // Turned off on this browser: it goes from the reader's devices, never from another's.
  it('takes a browser out by its address, for its own reader only', async () => {
    await withScope(congregationId, async tx => {
      await registerPushDevice(tx, reach(), subscription(7), 'BKey')
      await registerPushDevice(tx, reach(colleague), subscription(8), 'BKey')
      await removePushEndpoint(tx, reach(), subscription(8).endpoint)
      await removePushEndpoint(tx, reach(), subscription(7).endpoint)
    })

    expect(await withScope(congregationId, tx => pushDevicesOf(tx, reach()))).toEqual([])
    expect(await withScope(congregationId, tx => pushDevicesOf(tx, reach(colleague)))).toHaveLength(1)
  })

  // Pushes signed with the instance's key could never reach a browser subscribed with another.
  it('refuses a browser subscribed with other keys than the instance’s', async () => {
    await expect(
      withScope(congregationId, tx => registerPushDevice(tx, reach(), subscription(9), 'BOtherKey')),
    ).rejects.toMatchObject({ field: 'vapidKey' })
  })

  it('keeps the day a device was turned on when its reader saves it again', async () => {
    await withScope(congregationId, tx => registerPushDevice(tx, reach(), subscription(10), 'BKey'))
    await testDb.pushDevice.updateMany({
      where: { endpoint: subscription(10).endpoint },
      data: { createdAt: new Date('2026-12-01T00:00:00Z') },
    })

    await withScope(congregationId, tx => registerPushDevice(tx, reach(), subscription(10), 'BKey'))

    const [device] = await withScope(congregationId, tx => pushDevicesOf(tx, reach()))
    expect(device?.createdAt).toBe('2026-12-01T00:00:00.000Z')
  })

  // Each congregation is its own site: the same browser is a device of each, apart.
  it('keeps the same browser as a device of two congregations', async () => {
    const stranger = (
      await testDb.userAccount.create({
        data: { email: `push-other-${ts}@test.com`, password: 'x', active: true, congregationId: otherCongregationId },
        select: { id: true },
      })
    ).id
    await withScope(congregationId, tx => registerPushDevice(tx, reach(), subscription(11), 'BKey'))
    await withScope(otherCongregationId, tx =>
      registerPushDevice(tx, { congregationId: otherCongregationId, userId: stranger }, subscription(11), 'BKey'),
    )

    expect(await withScope(congregationId, tx => pushTargetsOf(tx, reach()))).toHaveLength(1)
    expect(
      await withScope(otherCongregationId, tx =>
        pushTargetsOf(tx, { congregationId: otherCongregationId, userId: stranger }),
      ),
    ).toHaveLength(1)
  })
})
