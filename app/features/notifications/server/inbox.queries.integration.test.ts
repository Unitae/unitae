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

const { recordInbox } = await import('./inbox.server')
const { inboxOf, unreadInboxCount } = await import('./inbox.queries')

const ts = Date.now()
let congregationId: number
let otherCongregationId: number
let reader: number
let colleague: number
let stranger: number

const created = (title: string, documentId = 7) => ({ title, documentId })
const reach = () => ({ congregationId, userId: reader })

async function account(congregation: number, name: string): Promise<number> {
  const { id } = await withScope(congregation, tx =>
    tx.userAccount.create({
      data: {
        email: `inbox-${name}-${ts}@test.com`,
        password: 'x',
        firstname: name,
        active: true,
        congregationId: congregation,
      },
      select: { id: true },
    }),
  )
  return id
}

beforeAll(async () => {
  congregationId = (
    await testDb.congregation.create({ data: { name: `Inbox ${ts}`, slug: `inbox-${ts}`, active: true } })
  ).id
  otherCongregationId = (
    await testDb.congregation.create({ data: { name: `Inbox other ${ts}`, slug: `inbox-other-${ts}`, active: true } })
  ).id
  reader = await account(congregationId, 'reader')
  colleague = await account(congregationId, 'colleague')
  stranger = await account(otherCongregationId, 'stranger')
})

beforeEach(async () => {
  await testDb.inboxNotification.deleteMany({
    where: { congregationId: { in: [congregationId, otherCongregationId] } },
  })
})

afterAll(async () => {
  const ids = [congregationId, otherCongregationId]
  await testDb.inboxNotification.deleteMany({ where: { congregationId: { in: ids } } })
  await testDb.userAccount.deleteMany({ where: { congregationId: { in: ids } } })
  await testDb.congregation.deleteMany({ where: { id: { in: [congregationId, otherCongregationId] } } })
  await testDb.$disconnect()
})

describe('the bell’s notices, as read', () => {
  it('shows its reader their own notices, the newest first, worded and linked by their definition', async () => {
    await withScope(congregationId, async tx => {
      await recordInbox(tx, {
        ...reach(),
        type: 'board.document.created',
        payloads: [created('Ancien', 3)],
        source: 'a',
      })
      await recordInbox(tx, {
        ...reach(),
        type: 'board.document.created',
        payloads: [created('Récent', 4)],
        source: 'b',
      })
      await recordInbox(tx, {
        congregationId,
        userId: colleague,
        type: 'board.document.created',
        payloads: [created('Pas pour lui')],
        source: 'c',
      })
    })
    await testDb.inboxNotification.updateMany({
      where: { source: 'a' },
      data: { createdAt: new Date(Date.now() - 60_000) },
    })

    const items = await withScope(congregationId, tx =>
      inboxOf(tx, reach(), { now: new Date(), timeZone: 'Europe/Paris' }),
    )

    expect(items.map(item => item.link)).toEqual(['/board/documents/4/edit', '/board/documents/3/edit'])
    expect(items[0]).toMatchObject({ category: 'board', read: false, when: 'today' })
    expect(items[0]?.text).toContain('Récent')
  })

  it('links a single expiring document to its own page', async () => {
    const payloads = [{ documents: [{ id: 1, title: 'Un' }] }]
    await withScope(congregationId, tx =>
      recordInbox(tx, { ...reach(), type: 'board.document.expiring', payloads, source: 'event:1' }),
    )

    const [item] = await withScope(congregationId, tx => inboxOf(tx, reach(), { now: new Date(), timeZone: 'UTC' }))

    expect(item?.link).toBe('/board/documents/1/edit')
  })

  it('leaves out a notice it can no longer word, and one older than 90 days', async () => {
    await withScope(congregationId, async tx => {
      await recordInbox(tx, { ...reach(), type: 'gone.type.removed', payloads: [{}], source: 'unknown' })
      await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [{ title: 3 }], source: 'invalid' })
      await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [created('Vieux')], source: 'old' })
    })
    await testDb.inboxNotification.updateMany({
      where: { source: 'old' },
      data: { createdAt: new Date(Date.now() - 91 * 86_400_000) },
    })

    expect(await withScope(congregationId, tx => inboxOf(tx, reach(), { now: new Date(), timeZone: 'UTC' }))).toEqual(
      [],
    )
  })

  it('says when each arrived: today, this week, or earlier', async () => {
    const now = new Date('2026-12-17T18:00:00Z')
    await withScope(congregationId, async tx => {
      for (const source of ['today', 'week', 'earlier'])
        await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [created(source)], source })
    })
    const at = { today: '2026-12-17T07:30:00Z', week: '2026-12-14T09:00:00Z', earlier: '2026-12-02T09:00:00Z' }
    for (const [source, date] of Object.entries(at))
      await testDb.inboxNotification.updateMany({ where: { source }, data: { createdAt: new Date(date) } })

    const items = await withScope(congregationId, tx => inboxOf(tx, reach(), { now, timeZone: 'Europe/Paris' }))

    expect(items.map(item => item.when)).toEqual(['today', 'week', 'earlier'])
  })

  it('never shows another congregation’s notices', async () => {
    await withScope(otherCongregationId, tx =>
      recordInbox(tx, {
        congregationId: otherCongregationId,
        userId: stranger,
        type: 'board.document.created',
        payloads: [created('Ailleurs')],
        source: 'x',
      }),
    )

    expect(
      await withScope(congregationId, tx =>
        inboxOf(tx, { congregationId, userId: stranger }, { now: new Date(), timeZone: 'UTC' }),
      ),
    ).toEqual([])
  })

  // Late evening in New York is already tomorrow in UTC: the reader's day decides, and a week is six days back.
  it('groups by the reader’s own day, across midnight in UTC', async () => {
    const now = new Date('2026-12-17T15:00:00Z') // 10:00 on the 17th in New York
    const at = {
      yesterdayLate: '2026-12-17T04:30:00Z', // 23:30 on the 16th there
      sixDays: '2026-12-11T15:00:00Z',
      sevenDays: '2026-12-10T15:00:00Z',
    }
    await withScope(congregationId, async tx => {
      for (const source of Object.keys(at))
        await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [created(source)], source })
    })
    for (const [source, date] of Object.entries(at))
      await testDb.inboxNotification.updateMany({ where: { source }, data: { createdAt: new Date(date) } })

    const items = await withScope(congregationId, tx => inboxOf(tx, reach(), { now, timeZone: 'America/New_York' }))

    expect(items.map(item => item.when)).toEqual(['week', 'week', 'earlier'])
  })

  it('counts on the bell only what the list can show: the unread of the last 90 days', async () => {
    await withScope(congregationId, async tx => {
      await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [created('Neuf')], source: 'new' })
      await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [created('Vieux')], source: 'old' })
    })
    await testDb.inboxNotification.updateMany({
      where: { source: 'old' },
      data: { createdAt: new Date(Date.now() - 91 * 86_400_000) },
    })

    expect(await withScope(congregationId, tx => unreadInboxCount(tx, reach()))).toBe(1)
  })
})
