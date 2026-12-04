import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { Audience } from '~/features/events/model/audience'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: () => {},
}))

// A kind counted for the averages while something is being made private in it (D80 (3)): whoever takes the kind's
// lock second reads it as the first one left it. Two transactions at once, so committed, and cleaned up after.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 4,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

const { createProgrammeOnDay } = await import('./programme-creation.server')
const { changeEventKind } = await import('./event-kind-change.server')
const { writeAudience } = await import('./event-audience.server')

const stamp = `audience-race-${process.pid}-${Date.now()}`
let congregationId = 0
let memberId = 0
let actorId = 0

beforeAll(async () => {
  congregationId = (await testDb.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
  memberId = (await testDb.member.create({ data: { firstname: 'A', lastname: stamp, congregationId } })).id
  actorId = (
    await testDb.userAccount.create({ data: { email: `${stamp}@test.invalid`, password: 'x', congregationId } })
  ).id
})

afterAll(async () => {
  const where = { congregationId }
  await testDb.eventAudience.deleteMany({ where })
  await testDb.event.deleteMany({ where })
  await testDb.eventTemplate.deleteMany({ where })
  await testDb.userAccount.deleteMany({ where })
  await testDb.member.deleteMany({ where })
  // What a broken refusal let through is audited in its transaction.
  await testDb.auditLog.deleteMany({ where })
  await testDb.congregation.delete({ where: { id: congregationId } })
  await testDb.$disconnect()
})

const forOne = (): Audience => ({ restricted: true, groups: [], roles: [], members: [memberId] })

async function kind(name: string): Promise<number> {
  return (await testDb.eventTemplate.create({ data: { name, key: `${name}-${stamp}`, congregationId } })).id
}

/**
 * Counts `kindId` for the averages in a transaction that holds its row, runs `fn` meanwhile, and commits once `fn`
 * waits for the row: what `fn` answers.
 */
async function whileCounted<T>(kindId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  let release = () => {}
  const held = new Promise<void>(resolve => {
    release = resolve
  })
  let holding = () => {}
  const updated = new Promise<void>(resolve => {
    holding = resolve
  })
  const counting = testDb.$transaction(
    async tx => {
      await tx.$executeRaw`UPDATE "EventTemplate" SET "attendanceKind" = 'midweek' WHERE "id" = ${kindId}`
      holding()
      await held
    },
    { timeout: 30_000 },
  )
  await updated
  const acting = testDb.$transaction(
    async tx => {
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      return fn(tx).catch((error: unknown) => error as T)
    },
    { timeout: 30_000 },
  )
  const deadline = Date.now() + 10_000
  for (;;) {
    const [{ waiting }] = await testDb.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS "waiting" FROM pg_stat_activity
      WHERE "datname" = current_database() AND "wait_event_type" = 'Lock' AND "query" LIKE '%FOR UPDATE%'`
    if (waiting > 0 || Date.now() > deadline) break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  release()
  await counting
  return acting
}

describe('a kind counted while something of it is made private', () => {
  it('refuses a private event created in it meanwhile', async () => {
    const kindId = await kind('creation')
    const outcome = await whileCounted(kindId, tx =>
      createProgrammeOnDay(
        tx,
        { templateId: kindId, day: '2027-03-10', audience: forOne() },
        { congregationId, timezone: 'Europe/Paris', actorId },
      ),
    )
    expect(outcome).toMatchObject({ field: 'audience' })
    expect(await testDb.event.count({ where: { templateId: kindId } })).toBe(0)
  })

  it('refuses moving a private event to it meanwhile', async () => {
    const from = await kind('from')
    const to = await kind('to')
    const event = await testDb.event.create({
      data: {
        name: 'Privé',
        templateId: from,
        startDate: new Date('2027-03-11T09:00:00Z'),
        endDate: new Date('2027-03-11T10:00:00Z'),
        restricted: true,
        congregationId,
      },
    })
    await testDb.$transaction(tx => writeAudience(tx, { eventId: event.id }, forOne(), congregationId))
    const change = { kindId: to, keep: [], remove: [], add: [] }
    const outcome = await whileCounted(to, tx =>
      changeEventKind(tx, () => true, actorId, event.id, change as never, congregationId),
    )
    expect(outcome).toEqual({ reason: 'restricted' })
    expect((await testDb.event.findUniqueOrThrow({ where: { id: event.id } })).templateId).toBe(from)
  })
})
