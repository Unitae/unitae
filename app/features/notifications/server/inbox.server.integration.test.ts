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

const { recordInbox, markInboxRead, markAllInboxRead, deleteOldInbox } = await import('./inbox.server')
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

describe('the inbox behind the bell', () => {
  it('keeps one row for a delivery written again after a failure', async () => {
    const delivery = { ...reach(), type: 'board.document.created', payloads: [created('Nettoyage')], source: 'job:41' }

    await withScope(congregationId, tx => recordInbox(tx, delivery))
    await withScope(congregationId, tx => recordInbox(tx, delivery))

    expect(await testDb.inboxNotification.count({ where: { userId: reader } })).toBe(1)
  })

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

  it('counts and marks only its reader’s unread notices', async () => {
    await withScope(congregationId, async tx => {
      await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [created('1')], source: '1' })
      await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [created('2')], source: '2' })
      await recordInbox(tx, {
        congregationId,
        userId: colleague,
        type: 'board.document.created',
        payloads: [created('3')],
        source: '3',
      })
    })
    const [first] = await withScope(congregationId, tx => inboxOf(tx, reach(), { now: new Date(), timeZone: 'UTC' }))
    const colleagues = await testDb.inboxNotification.findFirstOrThrow({ where: { userId: colleague } })

    await withScope(congregationId, async tx => {
      await markInboxRead(tx, reach(), first?.id ?? 0)
      // Another person's notice is never marked by this reader.
      await markInboxRead(tx, reach(), colleagues.id)
    })

    expect(await withScope(congregationId, tx => unreadInboxCount(tx, reach()))).toBe(1)
    expect(await withScope(congregationId, tx => unreadInboxCount(tx, { congregationId, userId: colleague }))).toBe(1)

    await withScope(congregationId, tx => markAllInboxRead(tx, reach()))

    expect(await withScope(congregationId, tx => unreadInboxCount(tx, reach()))).toBe(0)
    expect(await withScope(congregationId, tx => unreadInboxCount(tx, { congregationId, userId: colleague }))).toBe(1)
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

  it('forgets notices older than 90 days', async () => {
    await withScope(congregationId, async tx => {
      await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [created('Vieux')], source: 'old' })
      await recordInbox(tx, { ...reach(), type: 'board.document.created', payloads: [created('Neuf')], source: 'new' })
    })
    await testDb.inboxNotification.updateMany({
      where: { source: 'old' },
      data: { createdAt: new Date(Date.now() - 91 * 86_400_000) },
    })

    await deleteOldInbox(testDb, new Date())

    expect((await testDb.inboxNotification.findMany({ where: { userId: reader } })).map(row => row.source)).toEqual([
      'new',
    ])
  })
})
