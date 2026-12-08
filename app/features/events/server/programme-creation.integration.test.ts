// Programme creation against a real database, in a congregation west of UTC: the unit suite (mocked Prisma) cannot
// tell whether the day bounds used to find the programmes that already exist are the congregation's days.

import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { createProgrammeOnDay } from '~/features/events/server/programme-creation.server'
import { ensureKindScheduleTemplate } from '~/features/events/server/schedule-templates.server'
import { combineLocalDateTime } from '~/shared/utils/event-time'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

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
let existingId: number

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
      data: { name: 'Réunion de semaine', key: `midweek-${ts}`, congregationId: congId },
    })
    midweekId = midweek.id
    // Its hours come from its repetition (Thursdays, 19:00 to 20:45), never from the kind.
    await tx.recurrenceRule.create({
      data: {
        eventKindId: midweek.id,
        weekDay: 4,
        startTime: '19:00',
        endTime: '20:45',
        validFrom: '2026-01-01',
        congregationId: congId,
      },
    })
    const midweekProgramme = (await ensureKindScheduleTemplate(
      tx as never,
      midweek.id,
      congId,
      ScheduleKind.Programme,
    )) as number
    await tx.templateItem.create({
      data: { name: 'Joyaux', order: 1, durationMin: 10, scheduleTemplateId: midweekProgramme, congregationId: congId },
    })
    const memorial = await tx.eventTemplate.create({
      data: { name: 'Mémorial', key: `memorial-${ts}`, congregationId: congId },
    })
    memorialId = memorial.id
    freeformId = (
      await tx.eventTemplate.create({
        data: { name: 'Autre événement', key: 'freeform', congregationId: congId },
      })
    ).id
    // Thursday 19 November, 20:30 in Martinique: already Friday in UTC. A programme already prepared.
    existingId = (
      await writeFixtureEvent(
        tx as never,
        congId,
        {
          name: 'Réunion de semaine',
          templateId: midweek.id,
          startDate: combineLocalDateTime('2026-11-19', '20:30', MARTINIQUE),
          endDate: combineLocalDateTime('2026-11-19', '22:15', MARTINIQUE),
          createdById: account.id,
        },
        { schedules: [{ kind: 'programme', status: 'published' }], items: [{ name: 'Joyaux' }] },
      )
    ).eventId
  })
})

afterAll(async () => {
  await testDb.item.deleteMany({ where: { congregationId: congId } })
  await testDb.templateItem.deleteMany({ where: { congregationId: congId } })
  await testDb.scheduleTemplate.deleteMany({ where: { congregationId: congId } })
  await testDb.recurrenceRule.deleteMany({ where: { congregationId: congId } })
  await testDb.event.deleteMany({ where: { congregationId: congId } })
  await testDb.eventTemplate.deleteMany({ where: { congregationId: congId } })
  await testDb.auditLog.deleteMany({ where: { congregationId: congId } })
  await testDb.userAccount.deleteMany({ where: { congregationId: congId } })
  await testDb.congregation.delete({ where: { id: congId } })
  await testDb.$disconnect()
})

describe('programme creation west of UTC (integration)', () => {
  it('creates the event on its Martinique day, at its kind’s hours there', async () => {
    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: midweekId, day: '2026-11-12' }, ctx()),
    )

    const event = await testDb.event.findFirstOrThrow({
      where: { id: created.id },
      select: { startDate: true, _count: { select: { items: true } } },
    })
    expect(event.startDate.toISOString()).toBe('2026-11-12T23:00:00.000Z')
    expect(event._count.items).toBe(1)
    const audit = await testDb.auditLog.findMany({
      where: { congregationId: congId, action: 'event.created', entityId: created.id },
      select: { actorId: true },
    })
    expect(audit).toEqual([{ actorId: accountId }])
  })

  it('refuses a second programme of the template on a Martinique day, naming the first', async () => {
    const refusal = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: midweekId, day: '2026-11-19' }, ctx()),
    ).catch(error => error)

    expect(refusal).toMatchObject({ message: 'programme_exists', eventId: existingId })
  })

  // The refusal is for that kind on that Martinique day: the Friday the event's UTC date names is free, and so is the day
  // for another kind.
  it('leaves the next day to the kind, and the same day to another', async () => {
    const onDay = (templateId: number, day: string) =>
      withScope(congId, tx => createProgrammeOnDay(tx, { templateId, day }, ctx()))

    expect((await onDay(midweekId, '2026-11-20')).day).toBe('2026-11-20')
    expect((await onDay(memorialId, '2026-11-19')).day).toBe('2026-11-19')
  })

  it('creates the Memorial on its day', async () => {
    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: memorialId, day: '2027-03-23' }, ctx()),
    )

    const event = await testDb.event.findUniqueOrThrow({ where: { id: created.id }, select: { startDate: true } })
    expect(event.startDate.toISOString()).toBe('2027-03-23T23:00:00.000Z')
  })

  // A kind lasting whole days: its event runs from its first day's start to its last day's end, with no hours.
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

  // A system template has nothing for a programme to copy: none is created from it.
  it('never creates a programme from the freeform template', async () => {
    const before = await testDb.event.count({ where: { congregationId: congId, templateId: freeformId } })

    await expect(
      withScope(congId, tx => createProgrammeOnDay(tx, { templateId: freeformId, day: '2027-01-14' }, ctx())),
    ).rejects.toThrow()
    expect(await testDb.event.count({ where: { congregationId: congId, templateId: freeformId } })).toBe(before)
  })
})

// The form offers any whole-days kind a last day, prefilled with its own length: a single event may run longer.
describe('a whole-days type, with a last day (integration)', () => {
  it('runs to the last day given, in the congregation’s zone', async () => {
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
    const created = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: week.id, day: '2027-10-04', lastDay: '2027-10-20' }, ctx()),
    )
    const event = await testDb.event.findUniqueOrThrow({
      where: { id: created.id },
      select: { startDate: true, endDate: true, allDay: true },
    })
    expect(event).toEqual({
      startDate: combineLocalDateTime('2027-10-04', '00:00', MARTINIQUE),
      endDate: combineLocalDateTime('2027-10-20', '23:59', MARTINIQUE),
      allDay: true,
    })
  })
})

describe('« Créer un nouvel évènement », its format (integration)', () => {
  it('creates a kind’s event with the format it is given, and none when it is given none', async () => {
    const given = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: midweekId, day: '2027-06-03', format: 'Hybrid' }, ctx()),
    )
    const none = await withScope(congId, tx =>
      createProgrammeOnDay(tx, { templateId: memorialId, day: '2027-06-04' }, ctx()),
    )
    const formats = await testDb.event.findMany({
      where: { id: { in: [given.id, none.id] } },
      orderBy: { id: 'asc' },
      select: { format: true },
    })
    expect(formats.map(event => event.format)).toEqual(['Hybrid', null])
  })
})
