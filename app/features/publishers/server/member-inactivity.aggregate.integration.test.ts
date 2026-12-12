import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { MemberId } from '~/shared/types/branded'

// Audit is fire-and-forget; capture calls without touching the DB.
const auditMock = vi.fn()
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: (...args: unknown[]) => auditMock(...args),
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

const { markInactiveSince } = await import('./member-inactivity.aggregate')
const { monthOfInactivity } = await import('../model/inactive-month')
const { wasInactiveDuring } = await import('../model/inactive')
const { ConflictError, ValidationError } = await import('~/shared/errors/app-error.server')

// The refusals name the month: the baptism's, and the latest report where they preached.
const DECEMBER_2018_RE = /décembre 2018/
const APRIL_2026_RE = /avril 2026/
const JULY_2019_RE = /juillet 2019/
const NOVEMBER_2026_RE = /novembre 2026/

const ts = Date.now()
let congId: number
let n = 0
// Months are 0-indexed, as in PublisherActivity.
const NOW = { year: 2026, month: 11 }
const PAST = new Date('2026-01-01T00:00:00Z')

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Inactivity ${ts}`, slug: `inactivity-${ts}`, active: true },
  })
  congId = cong.id
})

beforeEach(() => auditMock.mockClear())

afterAll(async () => {
  await withScope(congId, async tx => {
    await tx.publisherActivity.deleteMany({})
    await tx.member.updateMany({ data: { publisherGroupId: null } })
    await tx.publisherGroup.deleteMany({})
    await tx.member.deleteMany({})
  })
  await testDb.congregation.deleteMany({ where: { id: congId } })
  await testDb.$disconnect()
})

async function publisher(
  data: {
    birthDate?: Date
    baptismDate?: Date
    inactiveAt?: Date
    leftAt?: Date
    anonymizedAt?: Date
    isPublisher?: boolean
  } = {},
) {
  n += 1
  const overseer = await testDb.member.create({
    data: { firstname: `Lead-${n}`, lastname: `Inactivity-${ts}`, isPublisher: true, congregationId: congId },
  })
  const group = await testDb.publisherGroup.create({
    data: { name: `Inactivity-${n}-${ts}`, adress: '', responsibleId: overseer.id, congregationId: congId },
  })
  const member = await testDb.member.create({
    data: {
      firstname: `Person-${n}`,
      lastname: `Inactivity-${ts}`,
      isPublisher: data.isPublisher ?? true,
      birthDate: data.birthDate ?? null,
      baptismDate: data.baptismDate ?? null,
      inactiveAt: data.inactiveAt ?? null,
      leftAt: data.leftAt ?? null,
      anonymizedAt: data.anonymizedAt ?? null,
      publisherGroupId: group.id,
      congregationId: congId,
    },
  })
  await testDb.publisherGroup.update({ where: { id: group.id }, data: { updatedAt: PAST } })
  return { member, group }
}

const report = (publisherId: number, year: number, month: number, preached: boolean) =>
  testDb.publisherActivity.create({
    data: { publisherId, year, month, isPublisher: preached, hours: null, congregationId: congId },
  })

const mark = (memberId: number, since: { year: number; month: number }) =>
  withScope(congId, tx => markInactiveSince(tx, memberId as MemberId, congId, 1, since, NOW))

const inactiveAtOf = async (id: number) => (await testDb.member.findUniqueOrThrow({ where: { id } })).inactiveAt
const groupStampOf = async (id: number) => (await testDb.publisherGroup.findUniqueOrThrow({ where: { id } })).updatedAt

describe('markInactiveSince', () => {
  it('marks an active publisher inactive from a past month, which the S-1 reads from that month on', async () => {
    const { member } = await publisher()

    await mark(member.id, { year: 2024, month: 2 })

    const inactiveAt = await inactiveAtOf(member.id)
    expect(inactiveAt && monthOfInactivity(inactiveAt)).toEqual({ year: 2024, month: 2 })
    expect(wasInactiveDuring(inactiveAt, 2024, 1)).toBe(false)
    expect(wasInactiveDuring(inactiveAt, 2024, 2)).toBe(true)
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'publisher.inactivated',
        entityId: member.id,
        metadata: { trigger: 'manual', since: '2024-03' },
      }),
    )
  })

  it('corrects the month of someone already inactive, and records the correction', async () => {
    const { member } = await publisher({ inactiveAt: new Date(2026, 10, 1, 12) })

    await mark(member.id, { year: 2025, month: 8 })

    const inactiveAt = await inactiveAtOf(member.id)
    expect(inactiveAt && monthOfInactivity(inactiveAt)).toEqual({ year: 2025, month: 8 })
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'publisher.inactive_month_changed',
        entityId: member.id,
        metadata: { from: '2026-11', since: '2025-09' },
      }),
    )
  })

  it('touches the group when marking, not when only the month is corrected', async () => {
    const marked = await publisher()
    const corrected = await publisher({ inactiveAt: new Date(2026, 10, 1, 12) })

    await mark(marked.member.id, { year: 2026, month: 5 })
    await mark(corrected.member.id, { year: 2026, month: 5 })

    expect(await groupStampOf(marked.group.id)).not.toEqual(PAST)
    expect(await groupStampOf(corrected.group.id)).toEqual(PAST)
  })

  it('refuses a month still to come, and writes nothing', async () => {
    const { member } = await publisher()

    await expect(mark(member.id, { year: 2027, month: 0 })).rejects.toBeInstanceOf(ValidationError)
    expect(await inactiveAtOf(member.id)).toBeNull()
  })

  it('refuses a month before the person was born, and accepts their birth month', async () => {
    const { member } = await publisher({ birthDate: new Date('2010-06-15T00:00:00Z') })

    await expect(mark(member.id, { year: 2010, month: 4 })).rejects.toBeInstanceOf(ValidationError)
    expect(await inactiveAtOf(member.id)).toBeNull()

    await mark(member.id, { year: 2010, month: 5 })
    expect(await inactiveAtOf(member.id)).not.toBeNull()
  })

  // Someone is active in the month of their baptism, and inactivity means six months in a row without preaching.
  it('refuses a month less than seven months after the baptism, naming both, and accepts the 7th', async () => {
    const { member } = await publisher({ baptismDate: new Date('2018-12-05T00:00:00Z') })

    const refusal = mark(member.id, { year: 2019, month: 5 })

    await expect(refusal).rejects.toBeInstanceOf(ValidationError)
    await expect(refusal).rejects.toThrow(DECEMBER_2018_RE)
    await expect(refusal).rejects.toThrow(JULY_2019_RE)
    expect(await inactiveAtOf(member.id)).toBeNull()

    await mark(member.id, { year: 2019, month: 6 })
    expect(await inactiveAtOf(member.id)).not.toBeNull()
  })

  it('refuses while a report says they preached in the six months before or since, naming the latest one', async () => {
    const { member } = await publisher()
    await report(member.id, 2025, 6, true)
    await report(member.id, 2026, 0, true)
    await report(member.id, 2026, 3, true)
    await report(member.id, 2026, 6, false)

    const refusal = mark(member.id, { year: 2025, month: 11 })

    await expect(refusal).rejects.toBeInstanceOf(ConflictError)
    await expect(refusal).rejects.toThrow(APRIL_2026_RE)
    await expect(refusal).rejects.toThrow(NOVEMBER_2026_RE)
    expect(await inactiveAtOf(member.id)).toBeNull()
  })

  it('refuses up to six months after a report where they preached, and accepts the 7th, across a year', async () => {
    const { member } = await publisher()
    await report(member.id, 2025, 8, true)

    for (const since of [
      { year: 2025, month: 8 },
      { year: 2026, month: 2 },
    ]) {
      await expect(mark(member.id, since)).rejects.toBeInstanceOf(ConflictError)
    }
    expect(await inactiveAtOf(member.id)).toBeNull()

    await mark(member.id, { year: 2026, month: 3 })
    const inactiveAt = await inactiveAtOf(member.id)
    expect(inactiveAt && monthOfInactivity(inactiveAt)).toEqual({ year: 2026, month: 3 })
  })

  it('refuses a correction to a month before a report where they preached, keeping the month they had', async () => {
    const was = new Date(2026, 10, 1, 12)
    const { member } = await publisher({ inactiveAt: was })
    await report(member.id, 2026, 2, true)

    await expect(mark(member.id, { year: 2026, month: 0 })).rejects.toBeInstanceOf(ConflictError)

    expect(await inactiveAtOf(member.id)).toEqual(was)
  })

  it('changes nothing, and records nothing, for a correction to the month they already have', async () => {
    const was = new Date(2026, 10, 1, 12)
    const { member } = await publisher({ inactiveAt: was })

    await mark(member.id, { year: 2026, month: 10 })

    expect(await inactiveAtOf(member.id)).toEqual(was)
    expect(auditMock).not.toHaveBeenCalled()
  })

  it('refuses someone who left, was anonymised, or is not a publisher', async () => {
    const left = await publisher({ leftAt: new Date('2026-03-01T00:00:00Z') })
    const anonymised = await publisher({ anonymizedAt: new Date('2026-03-01T00:00:00Z') })
    const student = await publisher({ isPublisher: false })

    for (const { member } of [left, anonymised, student]) {
      await expect(mark(member.id, { year: 2026, month: 0 })).rejects.toBeInstanceOf(ConflictError)
    }
  })
})
