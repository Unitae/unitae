import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { ConflictError, ValidationError } from '~/shared/errors/app-error.server'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

// Adding a meeting from the attendance page, and removing one, against the database: the day the type already has a
// meeting on, the counts that go with a removed meeting, and a meeting holding a schedule, which stays.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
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

const { addMeeting, removeMeeting } = await import('./attendance-meetings.server')
const { ProgrammeExistsError } = await import('./programme-creation.server')

const PARIS = 'Europe/Paris'
// Wednesday 16 December 2026, 10:00 in Paris.
const NOW = new Date('2026-12-16T09:00:00Z')
const ts = Date.now()
let congregationId: number
let actorId: number
let midweekId: number
let uncountedId: number
let ctx: { congregationId: number; timezone: string; actorId: number }

beforeAll(async () => {
  congregationId = (
    await testDb.congregation.create({
      data: { name: `Add meeting ${ts}`, slug: `add-meeting-${ts}`, active: true, timezone: PARIS },
    })
  ).id
  await withScope(congregationId, async tx => {
    actorId = (
      await tx.userAccount.create({ data: { email: `add-meeting-${ts}@test.invalid`, password: 'x', congregationId } })
    ).id
    midweekId = (
      await tx.eventTemplate.create({
        data: { name: 'Réunion de semaine', key: `midweek-${ts}`, attendanceKind: 'midweek', congregationId },
      })
    ).id
    uncountedId = (
      await tx.eventTemplate.create({
        data: { name: 'Réunion des anciens', key: `elders-${ts}`, attendanceKind: 'none', congregationId },
      })
    ).id
    // On Thursdays: 18:30 until the end of August 2026, 19:00 since.
    await tx.recurrenceRule.createMany({
      data: [
        {
          eventKindId: midweekId,
          weekDay: 4,
          startTime: '18:30',
          endTime: '20:15',
          validFrom: '2019-01-01',
          validUntil: '2026-08-31',
          congregationId,
        },
        {
          eventKindId: midweekId,
          weekDay: 4,
          startTime: '19:00',
          endTime: '20:45',
          validFrom: '2026-09-01',
          congregationId,
        },
      ],
    })
  })
  ctx = { congregationId, timezone: PARIS, actorId }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

afterAll(async () => {
  if (congregationId) {
    await withScope(congregationId, async tx => {
      await tx.auditLog.deleteMany({})
      await tx.attendance.deleteMany({})
      await tx.item.deleteMany({})
      await tx.schedule.deleteMany({})
      await tx.event.deleteMany({})
      await tx.recurrenceRule.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.userAccount.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id: congregationId } })
  }
  await testDb.$disconnect()
})

function readEvent(id: number) {
  return withScope(congregationId, tx =>
    tx.event.findFirst({
      where: { id },
      select: {
        name: true,
        startDate: true,
        endDate: true,
        origin: true,
        createdById: true,
        templateId: true,
        recurrenceRuleId: true,
        schedulesGivenAt: true,
        _count: { select: { schedules: true, items: true } },
      },
    }),
  )
}

/** The audit row, its metadata read back from the JSON text it is stored as. */
async function auditOf(action: string, entityId: number) {
  const row = await withScope(congregationId, tx => tx.auditLog.findFirst({ where: { action, entityId } }))
  return row && { actorId: row.actorId, metadata: JSON.parse(String(row.metadata)) }
}

describe('addMeeting', () => {
  it('adds a past meeting of a counted type at the hours its repetition had that day, with no schedule', async () => {
    const { id } = await withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-03-05' }, ctx),
    )

    expect(await readEvent(id)).toEqual({
      name: 'Réunion de semaine',
      // 18:30 to 20:15 in Paris, in winter.
      startDate: new Date('2026-03-05T17:30:00Z'),
      endDate: new Date('2026-03-05T19:15:00Z'),
      origin: 'attendance',
      createdById: actorId,
      templateId: midweekId,
      recurrenceRuleId: null,
      schedulesGivenAt: null,
      _count: { schedules: 0, items: 0 },
    })
    expect(await auditOf('event.created', id)).toMatchObject({
      actorId,
      metadata: { templateId: midweekId, day: '2026-03-05', origin: 'attendance' },
    })
  })

  it('takes the hours it is given', async () => {
    const { id } = await withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-03-12', startTime: '19:30', endTime: '21:00' }, ctx),
    )

    expect(await readEvent(id)).toMatchObject({
      startDate: new Date('2026-03-12T18:30:00Z'),
      endDate: new Date('2026-03-12T20:00:00Z'),
    })
  })

  it('adds one years back, and one today', async () => {
    const old = await withScope(congregationId, tx => addMeeting(tx, { templateId: midweekId, day: '2019-10-03' }, ctx))
    const today = await withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-12-16' }, ctx),
    )

    expect(await readEvent(old.id)).toMatchObject({ startDate: new Date('2019-10-03T16:30:00Z') })
    expect(await readEvent(today.id)).toMatchObject({ origin: 'attendance' })
  })

  it('refuses a day still to come in the congregation', async () => {
    const added = withScope(congregationId, tx => addMeeting(tx, { templateId: midweekId, day: '2026-12-17' }, ctx))

    await expect(added).rejects.toBeInstanceOf(ValidationError)
    await expect(added).rejects.toMatchObject({ field: 'day' })
  })

  it('refuses a type whose meetings are not counted', async () => {
    const added = withScope(congregationId, tx => addMeeting(tx, { templateId: uncountedId, day: '2026-03-05' }, ctx))

    await expect(added).rejects.toBeInstanceOf(ValidationError)
    await expect(added).rejects.toMatchObject({ field: 'templateId' })
  })

  it('refuses wrong hours under their field', async () => {
    const added = withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-04-02', startTime: '20:00', endTime: '19:00' }, ctx),
    )

    await expect(added).rejects.toMatchObject({ field: 'endTime' })
  })

  it('refuses a day the type already has a meeting on, naming it', async () => {
    const first = await withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-04-09' }, ctx),
    )
    const second = withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-04-09', startTime: '10:00', endTime: '11:00' }, ctx),
    )

    await expect(second).rejects.toBeInstanceOf(ProgrammeExistsError)
    await expect(second).rejects.toMatchObject({ eventId: first.id })
  })
})

describe('removeMeeting', () => {
  it('removes a meeting without a schedule with its counts, and records them', async () => {
    const { id } = await withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-05-07' }, ctx),
    )
    await withScope(congregationId, tx =>
      tx.attendance.create({ data: { eventId: id, inPerson: 84, online: 12, congregationId } }),
    )

    expect(await withScope(congregationId, tx => removeMeeting(tx, id, ctx))).toBe(true)

    expect(await readEvent(id)).toBeNull()
    expect(await withScope(congregationId, tx => tx.attendance.findFirst({ where: { eventId: id } }))).toBeNull()
    expect(await auditOf('event.deleted', id)).toMatchObject({
      actorId,
      metadata: { from: 'attendance', inPerson: 84, online: 12 },
    })
  })

  it('removes a meeting the job created, once it holds no schedule', async () => {
    const id = (
      await withScope(congregationId, tx =>
        tx.event.create({
          data: {
            name: 'Réunion de semaine',
            templateId: midweekId,
            origin: 'job',
            startDate: new Date('2026-05-14T17:00:00Z'),
            endDate: new Date('2026-05-14T18:45:00Z'),
            congregationId,
          },
        }),
      )
    ).id

    expect(await withScope(congregationId, tx => removeMeeting(tx, id, ctx))).toBe(true)
    expect(await readEvent(id)).toBeNull()
  })

  it('refuses a meeting holding a schedule, and keeps it with its counts', async () => {
    const id = await withScope(
      congregationId,
      async tx =>
        (
          await writeFixtureEvent(
            tx as never,
            congregationId,
            {
              name: 'Réunion de semaine',
              templateId: midweekId,
              createdById: actorId,
              startDate: new Date('2026-05-21T17:00:00Z'),
              endDate: new Date('2026-05-21T18:45:00Z'),
            },
            { schedules: [{ kind: 'programme' }] },
          )
        ).eventId,
    )
    await withScope(congregationId, tx => tx.attendance.create({ data: { eventId: id, inPerson: 90, congregationId } }))

    await expect(withScope(congregationId, tx => removeMeeting(tx, id, ctx))).rejects.toBeInstanceOf(ConflictError)

    expect(await readEvent(id)).not.toBeNull()
    expect(await withScope(congregationId, tx => tx.attendance.findFirst({ where: { eventId: id } }))).toMatchObject({
      inPerson: 90,
    })
  })

  it('refuses an event whose type is not counted', async () => {
    const id = (
      await withScope(congregationId, tx =>
        tx.event.create({
          data: {
            name: 'Réunion des anciens',
            templateId: uncountedId,
            startDate: new Date('2026-05-28T17:00:00Z'),
            endDate: new Date('2026-05-28T18:45:00Z'),
            congregationId,
          },
        }),
      )
    ).id

    await expect(withScope(congregationId, tx => removeMeeting(tx, id, ctx))).rejects.toBeInstanceOf(ConflictError)
    expect(await readEvent(id)).not.toBeNull()
  })

  it('answers false for a meeting that does not exist', async () => {
    expect(await withScope(congregationId, tx => removeMeeting(tx, 999_999_999, ctx))).toBe(false)
  })
})
