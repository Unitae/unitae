// Programme creation against a real database, in a congregation west of UTC: the unit suite (mocked Prisma) cannot
// tell whether the day bounds used to find the programmes that already exist are the congregation's days.

import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { createProgrammeOnDay, createProgrammeSeries } from '~/features/events/server/programme-creation.server'
import { ValidationError } from '~/shared/errors/app-error.server'
import { addDays } from '~/shared/utils/calendar-day'
import { combineLocalDateTime } from '~/shared/utils/event-time'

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

const MARTINIQUE = 'America/Martinique'
const ts = Date.now()
let congId: number
let accountId: number
let midweekId: number
let memorialId: number
let freeformId: number

const ctx = () => ({ congregationId: congId, timezone: MARTINIQUE, actorId: accountId })

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `ProgrammeCreation ${ts}`, slug: `programme-creation-${ts}`, active: true, timezone: MARTINIQUE },
  })
  congId = cong.id

  await withScope(congId, async tx => {
    const account = await tx.userAccount.create({
      data: { email: `creator-${ts}@test.com`, password: 'hashed', active: true, congregationId: congId },
    })
    accountId = account.id
    const midweek = await tx.eventTemplate.create({
      data: {
        name: 'Réunion de semaine',
        key: `midweek-${ts}`,
        weekDay: 4,
        startTime: '19:00',
        endTime: '20:45',
        congregationId: congId,
        parts: { create: [{ name: 'Joyaux', order: 1, durationMin: 10, congregationId: congId }] },
      },
    })
    midweekId = midweek.id
    const memorial = await tx.eventTemplate.create({
      data: { name: 'Mémorial', key: `memorial-${ts}`, isRecurring: false, congregationId: congId },
    })
    memorialId = memorial.id
    freeformId = (
      await tx.eventTemplate.create({
        data: { name: 'Autre événement', key: 'freeform', isRecurring: false, congregationId: congId },
      })
    ).id
    // Thursday 19 November, 19:00 in Martinique: already Friday in UTC. A programme already prepared — it has a part —
    // unlike an empty meeting created ahead, which a series fills.
    await tx.event.create({
      data: {
        name: 'Réunion de semaine',
        templateId: midweek.id,
        startDate: combineLocalDateTime('2026-11-19', '19:00', MARTINIQUE),
        endDate: combineLocalDateTime('2026-11-19', '20:45', MARTINIQUE),
        createdById: account.id,
        congregationId: congId,
        eventParts: { create: [{ name: 'Joyaux', congregationId: congId }] },
      },
    })
  })
})

afterAll(async () => {
  await testDb.eventPart.deleteMany({ where: { congregationId: congId } })
  await testDb.templatePart.deleteMany({ where: { congregationId: congId } })
  await testDb.event.deleteMany({ where: { congregationId: congId } })
  await testDb.eventTemplate.deleteMany({ where: { congregationId: congId } })
  await testDb.auditLog.deleteMany({ where: { congregationId: congId } })
  await testDb.userAccount.deleteMany({ where: { congregationId: congId } })
  await testDb.congregation.delete({ where: { id: congId } })
  await testDb.$disconnect()
})

describe('programme creation west of UTC (integration)', () => {
  it('creates the missing Thursdays and recognises the one that exists, on Martinique days', async () => {
    const result = await withScope(congId, tx =>
      createProgrammeSeries(tx, { templateIds: [midweekId], from: '2026-11-12', to: '2026-11-26' }, ctx()),
    )

    expect(result.created.map(programme => programme.day)).toEqual(['2026-11-12', '2026-11-26'])
    expect(result.existing).toBe(1)

    const created = await testDb.event.findMany({
      where: { id: { in: result.created.map(programme => programme.id) } },
      orderBy: { startDate: 'asc' },
      select: { startDate: true, _count: { select: { items: true } } },
    })
    expect(created.map(event => event.startDate.toISOString())).toEqual([
      '2026-11-12T23:00:00.000Z',
      '2026-11-26T23:00:00.000Z',
    ])
    expect(created.map(event => event._count.items)).toEqual([1, 1])

    const audit = await testDb.auditLog.findMany({
      where: { congregationId: congId, action: 'event.created' },
      select: { entityId: true, actorId: true },
    })
    expect(audit).toEqual(
      expect.arrayContaining(result.created.map(programme => ({ entityId: programme.id, actorId: accountId }))),
    )
  })

  it('refuses a second programme of the template on a Martinique day, naming the first', async () => {
    const refusal = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: midweekId, day: '2026-11-19' }, ctx()),
    ).catch(error => error)

    expect(refusal).toMatchObject({ message: 'programme_exists' })
    expect(typeof refusal.eventId).toBe('number')
  })

  it('creates the Memorial on its day', async () => {
    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: memorialId, day: '2027-03-23' }, ctx()),
    )

    const event = await testDb.event.findUniqueOrThrow({ where: { id: created.id }, select: { startDate: true } })
    expect(event.startDate.toISOString()).toBe('2027-03-23T23:00:00.000Z')
  })

  // A kind lasting whole days (D14): its event runs from its first day's start to its last day's end, with no hours.
  it('creates an event of a whole-days kind over its days, in the congregation’s zone', async () => {
    const week = await withScope(congId, tx =>
      tx.eventTemplate.create({
        data: {
          name: 'Semaine de nettoyage',
          key: `cleaning-${ts}`,
          wholeDays: true,
          durationDays: 7,
          congregationId: congId,
        },
      }),
    )
    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: week.id, day: '2027-02-01' }, ctx()),
    )

    const event = await testDb.event.findUniqueOrThrow({
      where: { id: created.id },
      select: { startDate: true, endDate: true, allDay: true },
    })
    expect(event).toEqual({
      startDate: combineLocalDateTime('2027-02-01', '00:00', MARTINIQUE),
      endDate: combineLocalDateTime('2027-02-07', '23:59', MARTINIQUE),
      allDay: true,
    })
  })

  // A system template has nothing for a programme to copy: none is created from it, on a day or in a series.
  it('never creates a programme from the freeform template', async () => {
    const before = await testDb.event.count({ where: { congregationId: congId, templateId: freeformId } })

    await expect(
      withScope(congId, tx => createProgrammeOnDay(tx, { templateId: freeformId, day: '2027-01-14' }, ctx())),
    ).rejects.toThrow()
    expect(await testDb.event.count({ where: { congregationId: congId, templateId: freeformId } })).toBe(before)
  })
})

// « Une seule date » over several days (D14, D59): the event runs from the first day chosen to the last, which may be
// longer than its kind's default; the rules of the edit form apply (never before the first day, D23 for a counted kind).
describe('« Une seule date » over several days (integration)', () => {
  let longId: number
  let countedId: number
  let hoursId: number

  beforeAll(async () => {
    longId = (
      await withScope(congId, tx =>
        tx.eventTemplate.create({
          data: {
            name: 'Assemblée de circonscription',
            key: `district-${ts}`,
            wholeDays: true,
            durationDays: 2,
            congregationId: congId,
          },
        }),
      )
    ).id
    countedId = (
      await withScope(congId, tx =>
        tx.eventTemplate.create({
          data: {
            name: 'Commémoration comptée',
            key: `counted-days-${ts}`,
            wholeDays: true,
            durationDays: 1,
            attendanceKind: 'midweek',
            congregationId: congId,
          },
        }),
      )
    ).id
    hoursId = midweekId
  })

  const refusalOf = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (error: unknown) => error,
    )
  const eventCount = (templateId: number) => testDb.event.count({ where: { congregationId: congId, templateId } })

  it('creates the event from the first day to the last day chosen, when it runs longer than its kind', async () => {
    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: longId, day: '2027-05-03', lastDay: '2027-05-07' }, ctx()),
    )

    const event = await testDb.event.findUniqueOrThrow({
      where: { id: created.id },
      select: { startDate: true, endDate: true, allDay: true },
    })
    expect(event).toEqual({
      startDate: combineLocalDateTime('2027-05-03', '00:00', MARTINIQUE),
      endDate: combineLocalDateTime('2027-05-07', '23:59', MARTINIQUE),
      allDay: true,
    })
  })

  it('creates a two-day event when the last day is the kind’s own', async () => {
    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: longId, day: '2027-05-10', lastDay: '2027-05-11' }, ctx()),
    )
    const event = await testDb.event.findUniqueOrThrow({ where: { id: created.id }, select: { endDate: true } })
    expect(event.endDate).toEqual(combineLocalDateTime('2027-05-11', '23:59', MARTINIQUE))
  })

  it('refuses a last day before the first, naming the field and creating nothing', async () => {
    const before = await eventCount(longId)
    const refusal = await refusalOf(
      withScope(congId, tx =>
        createProgrammeOnDay(tx, { templateId: longId, day: '2027-05-20', lastDay: '2027-05-19' }, ctx()),
      ),
    )

    expect(refusal).toBeInstanceOf(ValidationError)
    expect(refusal).toMatchObject({ field: 'lastDay' })
    expect(await eventCount(longId)).toBe(before)
  })

  it('takes the kind’s own last day when none is sent', async () => {
    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: longId, day: '2027-05-21' }, ctx()),
    )
    const event = await testDb.event.findUniqueOrThrow({ where: { id: created.id }, select: { endDate: true } })
    expect(event.endDate).toEqual(combineLocalDateTime('2027-05-22', '23:59', MARTINIQUE))
  })

  it('accepts 31 days and refuses 32, the most one event may last', async () => {
    const day = '2027-06-01'
    const last31 = addDays(day, 30)
    const last32 = addDays(day, 31)

    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: longId, day, lastDay: last31 }, ctx()),
    )
    const event = await testDb.event.findUniqueOrThrow({ where: { id: created.id }, select: { endDate: true } })
    expect(event.endDate).toEqual(combineLocalDateTime(last31, '23:59', MARTINIQUE))

    const refusal = await refusalOf(
      withScope(congId, tx => createProgrammeOnDay(tx, { templateId: longId, day, lastDay: last32 }, ctx())),
    )
    expect(refusal).toMatchObject({ field: 'lastDay' })
  })

  it('refuses a counted kind over more than its first day (D23)', async () => {
    const refusal = await refusalOf(
      withScope(congId, tx =>
        createProgrammeOnDay(tx, { templateId: countedId, day: '2027-07-01', lastDay: '2027-07-02' }, ctx()),
      ),
    )
    expect(refusal).toMatchObject({ field: 'lastDay' })
  })

  it('keeps the hours of a timed kind and ignores a last day sent with it', async () => {
    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: hoursId, day: '2027-08-05', lastDay: '2027-08-09' }, ctx()),
    )
    const event = await testDb.event.findUniqueOrThrow({
      where: { id: created.id },
      select: { startDate: true, endDate: true, allDay: true },
    })
    expect(event).toEqual({
      startDate: combineLocalDateTime('2027-08-05', '19:00', MARTINIQUE),
      endDate: combineLocalDateTime('2027-08-05', '20:45', MARTINIQUE),
      allDay: false,
    })
  })
})
