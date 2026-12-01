// Programme creation against a real database, in a congregation west of UTC: the unit suite (mocked Prisma) cannot
// tell whether the day bounds used to find the programmes that already exist are the congregation's days.

import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { createProgrammeOnDay, createProgrammeSeries } from '~/features/events/server/programme-creation.server'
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

// A type made of whole days keeps its own length: a last day sent for it (never sent by the form) is ignored, since
// only « Autre évènement » takes one (the server decides, not the client).
describe('a whole-days type ignores a last day sent for it (integration)', () => {
  it('creates over the kind’s own days', async () => {
    const week = await withScope(congId, tx =>
      tx.eventTemplate.create({
        data: {
          name: 'Semaine de circonscription',
          key: `district-guard-${ts}`,
          wholeDays: true,
          durationDays: 3,
          congregationId: congId,
        },
      }),
    )
    const sent = { templateId: week.id, day: '2027-10-04', lastDay: '2027-10-20' } as {
      templateId: number
      day: string
    }
    const created = await withScope(congId, tx => createProgrammeOnDay(tx, sent, ctx()))
    const event = await testDb.event.findUniqueOrThrow({ where: { id: created.id }, select: { endDate: true } })
    expect(event.endDate).toEqual(combineLocalDateTime('2027-10-06', '23:59', MARTINIQUE))
  })
})

// An unticked date creates nothing that day and removes nothing already there, whoever made it (user, 2026-12-01): the
// meeting the job created ahead stays, untouched or answered. Under RLS.
describe('a series with unticked dates (integration)', () => {
  it('leaves the meetings created ahead on its unticked dates, the untouched one and the answered one', async () => {
    const [untouched, answered] = await withScope(congId, async tx => {
      const meeting = (day: string) =>
        tx.event.create({
          data: {
            name: 'Réunion de semaine',
            templateId: midweekId,
            origin: 'job',
            startDate: combineLocalDateTime(day, '19:00', MARTINIQUE),
            endDate: combineLocalDateTime(day, '20:45', MARTINIQUE),
            congregationId: congId,
          },
        })
      const ahead = await meeting('2027-01-07')
      const kept = await meeting('2027-01-14')
      const field = await tx.eventKindField.create({
        data: { eventKindId: midweekId, name: 'Lieu', type: 'text', congregationId: congId },
      })
      await tx.eventFieldValue.create({
        data: { eventId: kept.id, fieldId: field.id, value: 'Salle B', congregationId: congId },
      })
      return [ahead.id, kept.id]
    })

    const result = await withScope(congId, tx =>
      createProgrammeSeries(
        tx,
        {
          templateIds: [midweekId],
          from: '2027-01-04',
          to: '2027-01-17',
          skip: [`${midweekId}:2027-01-07`, `${midweekId}:2027-01-14`],
        },
        ctx(),
      ),
    )

    expect(result).toMatchObject({ created: [], skipped: 2 })
    const left = await withScope(congId, tx =>
      tx.event.findMany({
        where: { id: { in: [untouched, answered] } },
        select: { id: true, fieldValues: { select: { value: true } } },
        orderBy: { id: 'asc' },
      }),
    )
    expect(left).toEqual([
      { id: untouched, fieldValues: [] },
      { id: answered, fieldValues: [{ value: 'Salle B' }] },
    ])
  })
})
