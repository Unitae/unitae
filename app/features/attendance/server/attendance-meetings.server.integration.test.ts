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
const { ProgrammeExistsError } = await import('~/features/events/index.server')
const { audienceOf } = await import('~/features/events/index.server')
const { extendRecurringEvents } = await import('~/features/events/index.server')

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
      await tx.eventAudience.deleteMany({})
      await tx.attendance.deleteMany({})
      await tx.item.deleteMany({})
      await tx.schedule.deleteMany({})
      await tx.event.deleteMany({})
      await tx.recurrenceRule.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.userAccount.deleteMany({})
      await tx.role.deleteMany({})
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
      // A Wednesday: the type meets on Thursdays, so its hours are given.
      addMeeting(tx, { templateId: midweekId, day: '2026-12-16', startTime: '09:00', endTime: '10:00' }, ctx),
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

  it('asks for the hours on a weekday its type has no repetition on', async () => {
    // Sunday 8 March 2026: the type meets on Thursdays.
    const refused = withScope(congregationId, tx => addMeeting(tx, { templateId: midweekId, day: '2026-03-08' }, ctx))
    await expect(refused).rejects.toMatchObject({ field: 'startTime' })

    const { id } = await withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-03-08', startTime: '10:00', endTime: '11:45' }, ctx),
    )
    expect(await readEvent(id)).toMatchObject({ startDate: new Date('2026-03-08T09:00:00Z') })
  })

  // 23:30 UTC on 16 December is already the 17th in Paris.
  it('takes today in the congregation’s time zone', async () => {
    vi.setSystemTime(new Date('2026-12-16T23:30:00Z'))
    const hours = { startTime: '09:00', endTime: '10:00' }

    const added = await withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-12-17', ...hours }, ctx),
    )
    expect(await readEvent(added.id)).toMatchObject({ origin: 'attendance' })
    await expect(
      withScope(congregationId, tx => addMeeting(tx, { templateId: midweekId, day: '2026-12-18', ...hours }, ctx)),
    ).rejects.toMatchObject({ field: 'day' })
  })

  it('gives a meeting its type’s private audience', async () => {
    const { kindId, roleId } = await withScope(congregationId, async tx => {
      const role = await tx.role.create({ data: { key: `circuit-${ts}`, congregationId } })
      const kind = await tx.eventTemplate.create({
        data: { name: 'Visite', key: `visit-${ts}`, attendanceKind: 'separate', restricted: true, congregationId },
      })
      await tx.eventAudience.create({ data: { eventKindId: kind.id, roleId: role.id, congregationId } })
      return { kindId: kind.id, roleId: role.id }
    })

    const { id } = await withScope(congregationId, tx =>
      addMeeting(tx, { templateId: kindId, day: '2026-02-10', startTime: '19:00', endTime: '20:30' }, ctx),
    )

    const audience = await withScope(congregationId, tx => audienceOf(tx, { eventId: id }, congregationId))
    expect(audience).toEqual(
      await withScope(congregationId, tx => audienceOf(tx, { eventKindId: kindId }, congregationId)),
    )
    expect(audience).toMatchObject({ restricted: true, roles: [roleId] })
  })

  it('adds a meeting of a counted type lasting a whole day, with no hours', async () => {
    const kindId = await withScope(
      congregationId,
      async tx =>
        (
          await tx.eventTemplate.create({
            data: {
              name: 'Assemblée',
              key: `assembly-${ts}`,
              attendanceKind: 'separate',
              wholeDays: true,
              congregationId,
            },
          })
        ).id,
    )

    const { id } = await withScope(congregationId, tx => addMeeting(tx, { templateId: kindId, day: '2026-02-15' }, ctx))

    expect(await readEvent(id)).toMatchObject({
      startDate: new Date('2026-02-14T23:00:00Z'),
      endDate: new Date('2026-02-15T22:59:00Z'),
    })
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

// The job, run after a meeting of a repetition was added for today: it takes it as that day's occurrence, never a second.
describe('addMeeting, then the recurring-events job', () => {
  it('makes no second meeting the same day', async () => {
    // Thursday 17 December 2026, 09:00 in Paris.
    vi.setSystemTime(new Date('2026-12-17T08:00:00Z'))
    const kindId = await withScope(congregationId, async tx => {
      const kind = await tx.eventTemplate.create({
        data: { name: 'Réunion du jeudi', key: `thursday-${ts}`, attendanceKind: 'midweek', congregationId },
      })
      // Made up to last week: the job's next run starts today.
      await tx.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 4,
          startTime: '19:00',
          endTime: '20:45',
          validFrom: '2026-09-03',
          generatedUntil: '2026-12-10',
          congregationId,
        },
      })
      return kind.id
    })
    await withScope(congregationId, tx => addMeeting(tx, { templateId: kindId, day: '2026-12-17' }, ctx))

    await withScope(congregationId, tx =>
      extendRecurringEvents(tx, { congregationId, timeZone: PARIS, now: new Date('2026-12-17T08:00:00Z') }),
    )

    const thatDay = await withScope(congregationId, tx =>
      tx.event.findMany({
        where: {
          templateId: kindId,
          startDate: { gte: new Date('2026-12-16T23:00:00Z'), lt: new Date('2026-12-17T23:00:00Z') },
        },
        select: { origin: true },
      }),
    )
    expect(thatDay).toEqual([{ origin: 'attendance' }])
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
      metadata: { from: 'attendance', templateId: midweekId, day: '2026-05-07', inPerson: 84, online: 12 },
    })
  })

  // A count saved while the meeting is being removed is never lost silently: the removal waits for it, and records it.
  it('waits for a count being saved, and records it', async () => {
    const { id } = await withScope(congregationId, tx =>
      addMeeting(tx, { templateId: midweekId, day: '2026-06-04' }, ctx),
    )
    await withScope(congregationId, tx => tx.attendance.create({ data: { eventId: id, inPerson: 50, congregationId } }))

    let release = () => {}
    const held = new Promise<void>(resolve => {
      release = resolve
    })
    let saved = () => {}
    const written = new Promise<void>(resolve => {
      saved = resolve
    })
    // Another corrector's count, written and not yet committed.
    const saving = withScope(congregationId, async tx => {
      await tx.attendance.updateMany({ where: { eventId: id }, data: { online: 30 } })
      saved()
      await held
    })
    await written
    const removing = withScope(congregationId, tx => removeMeeting(tx, id, ctx))
    // Long enough for the removal to reach the counts before the other transaction commits.
    await new Promise(resolve => setTimeout(resolve, 200))
    release()
    await saving

    expect(await removing).toBe(true)
    expect((await auditOf('event.deleted', id))?.metadata).toMatchObject({ inPerson: 50, online: 30 })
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
