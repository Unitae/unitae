import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { PublisherType } from '~/shared/types/publisher-type'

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

const ts = Date.now()
let congregationId: number
let actorAccountId: number

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Auto Flow ${ts}`, slug: `auto-flow-${ts}`, active: true },
  })
  congregationId = cong.id

  await withScope(congregationId, async tx => {
    const member = await tx.member.create({
      data: { firstname: 'Actor', lastname: 'Manager', isPublisher: true, congregationId },
    })
    const account = await tx.userAccount.create({
      data: {
        email: `actor-auto-flow-${ts}@test.com`,
        password: 'hashed',
        active: true,
        memberId: member.id,
        congregationId,
      },
    })
    actorAccountId = account.id
  })
})

afterAll(async () => {
  await withScope(congregationId, async tx => {
    await tx.publisherActivity.deleteMany({ where: { congregationId } })
    await tx.userAccount.deleteMany({ where: { congregationId } })
    await tx.member.deleteMany({ where: { congregationId } })
  })
  await flushPendingAuditWrites()
  await testDb.auditLog.deleteMany({ where: { congregationId } })
  await testDb.congregation.delete({ where: { id: congregationId } })
  await testDb.$disconnect()
})

const { createPublisherActivity, updatePublisherActivity } = await import('./publisher-activity-mutations.server')
const { monthOfInactivity } = await import('../model/inactive-month')

const SIX_MONTHS = [
  { month: 8, year: 2025 },
  { month: 9, year: 2025 },
  { month: 10, year: 2025 },
  { month: 11, year: 2025 },
  { month: 0, year: 2026 },
  { month: 1, year: 2026 },
]

describe('publisher activity mutations → evaluator (integration)', () => {
  it('auto-flags inactive after 6 consecutive missed-preach reports and clears it on the next report where they preached', async () => {
    const publisher = await withScope(congregationId, tx =>
      tx.member.create({
        data: { firstname: 'Subject', lastname: `Streak ${ts}`, isPublisher: true, congregationId },
      }),
    )

    // File the first 5 missed-preach reports — should NOT flip yet.
    for (const slot of SIX_MONTHS.slice(0, 5)) {
      await withScope(congregationId, db =>
        createPublisherActivity(db, {
          publisherId: publisher.id,
          month: slot.month,
          year: slot.year,
          type: PublisherType.Normal,
          isPublisher: false,
          hours: 0,
          studies: 0,
          notes: '',
          congregationId,
          actorId: actorAccountId,
        }),
      )
    }

    const after5 = await withScope(congregationId, tx => tx.member.findUniqueOrThrow({ where: { id: publisher.id } }))
    expect(after5.inactiveAt).toBeNull()

    // 6th missed-preach report — auto-set fires.
    const sixth = SIX_MONTHS[5]
    await withScope(congregationId, db =>
      createPublisherActivity(db, {
        publisherId: publisher.id,
        month: sixth.month,
        year: sixth.year,
        type: PublisherType.Normal,
        isPublisher: false,
        hours: 0,
        studies: 0,
        notes: '',
        congregationId,
        actorId: actorAccountId,
      }),
    )

    const after6 = await withScope(congregationId, tx => tx.member.findUniqueOrThrow({ where: { id: publisher.id } }))
    expect(after6.inactiveAt).toBeInstanceOf(Date)

    // They preached: a publisher reports no hours, and the auto-clear still fires silently. The report is filed in its
    // own month's wake: six months without preaching from April would end in the future, so the inactivity lifts.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-04-10T10:00:00Z'))
    await withScope(congregationId, db =>
      createPublisherActivity(db, {
        publisherId: publisher.id,
        month: 2,
        year: 2026,
        type: PublisherType.Normal,
        isPublisher: true,
        hours: 0,
        studies: 1,
        notes: '',
        congregationId,
        actorId: actorAccountId,
      }),
    )

    const afterHours = await withScope(congregationId, tx =>
      tx.member.findUniqueOrThrow({ where: { id: publisher.id } }),
    )
    expect(afterHours.inactiveAt).toBeNull()
    vi.useRealTimers()
  })

  it('does not flip a publisher with mixed reports (only 5 of 6 are missed)', async () => {
    const publisher = await withScope(congregationId, tx =>
      tx.member.create({
        data: { firstname: 'Mixed', lastname: `Streak ${ts}`, isPublisher: true, congregationId },
      }),
    )

    // 5 missed + 1 preached among the latest 6 → no flip.
    for (let i = 0; i < 5; i++) {
      const slot = SIX_MONTHS[i]
      await withScope(congregationId, db =>
        createPublisherActivity(db, {
          publisherId: publisher.id,
          month: slot.month,
          year: slot.year,
          type: PublisherType.Normal,
          isPublisher: false,
          hours: 0,
          studies: 0,
          notes: '',
          congregationId,
          actorId: actorAccountId,
        }),
      )
    }

    const preachedSlot = SIX_MONTHS[5]
    await withScope(congregationId, db =>
      createPublisherActivity(db, {
        publisherId: publisher.id,
        month: preachedSlot.month,
        year: preachedSlot.year,
        type: PublisherType.Normal,
        isPublisher: true,
        hours: 2,
        studies: 0,
        notes: '',
        congregationId,
        actorId: actorAccountId,
      }),
    )

    const result = await withScope(congregationId, tx => tx.member.findUniqueOrThrow({ where: { id: publisher.id } }))
    expect(result.inactiveAt).toBeNull()
  })
})

// Inactivity means six months in a row without preaching. A report where they preached in those six months or since
// (entered late, or corrected) moves the inactivity to the 7th month after their latest such report, or lifts it when
// that month is still to come (#865).
describe('a report where they preached, against six months of inactivity (integration)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const file = (publisherId: number, year: number, month: number, preached: boolean) =>
    withScope(congregationId, db =>
      createPublisherActivity(db, {
        publisherId,
        month,
        year,
        type: PublisherType.Normal,
        isPublisher: preached,
        hours: 0,
        studies: 0,
        notes: '',
        congregationId,
        actorId: actorAccountId,
      }),
    )

  const inactiveMonthOf = async (id: number) => {
    const { inactiveAt } = await withScope(congregationId, tx => tx.member.findUniqueOrThrow({ where: { id } }))
    return inactiveAt && monthOfInactivity(inactiveAt)
  }

  async function inactiveFromMarch2021() {
    const person = await withScope(congregationId, tx =>
      tx.member.create({
        data: { firstname: 'Review', lastname: `Streak ${ts}`, isPublisher: true, congregationId },
      }),
    )
    // September 2020 to February 2021 without preaching: inactive from March 2021.
    const reports = []
    for (const [year, month] of [
      [2020, 8],
      [2020, 9],
      [2020, 10],
      [2020, 11],
      [2021, 0],
      [2021, 1],
    ]) {
      reports.push(await file(person.id, year, month, false))
    }
    expect(await inactiveMonthOf(person.id)).toEqual({ year: 2021, month: 2 })
    return { person, reports }
  }

  it('moves the inactivity when one of the six reports is corrected to say they preached', async () => {
    const { person, reports } = await inactiveFromMarch2021()
    const november = reports[2]

    await withScope(congregationId, db =>
      updatePublisherActivity(db, november.id, congregationId, actorAccountId, {
        type: PublisherType.Normal,
        isPublisher: true,
        hours: 0,
        studies: 0,
        notes: '',
      }),
    )

    // November 2020: six months without preaching from December, inactive from June 2021.
    expect(await inactiveMonthOf(person.id)).toEqual({ year: 2021, month: 5 })
  })

  it('lifts the inactivity when the 7th month after the report is still to come', async () => {
    const { person } = await inactiveFromMarch2021()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2021-05-15T10:00:00Z'))

    await file(person.id, 2021, 3, true)

    expect(await inactiveMonthOf(person.id)).toBeNull()
  })

  it('leaves the inactivity alone for a report older than the six months', async () => {
    const { person } = await inactiveFromMarch2021()

    await file(person.id, 2020, 7, true)

    expect(await inactiveMonthOf(person.id)).toEqual({ year: 2021, month: 2 })
  })
})
