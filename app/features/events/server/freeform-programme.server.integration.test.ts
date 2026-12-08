// « Autre évènement » over hours or over whole days, against a real database, in a congregation west of UTC: the days
// and the hours are the congregation's, and a whole-days event runs from 00:00 on its first day to 23:59 on its last.

import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { createFreeformProgramme } from '~/features/events/server/freeform-programme.server'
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

const ctx = () => ({ congregationId: congId, timezone: MARTINIQUE, actorId: accountId })

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Freeform ${ts}`, slug: `freeform-${ts}`, active: true, timezone: MARTINIQUE },
  })
  congId = cong.id
  await withScope(congId, async tx => {
    const account = await tx.userAccount.create({
      data: { email: `freeform-${ts}@test.com`, password: 'hashed', active: true, congregationId: congId },
    })
    accountId = account.id
    await tx.eventTemplate.create({
      data: { name: 'Autre évènement', key: 'freeform', congregationId: congId },
    })
  })
})

afterAll(async () => {
  await testDb.event.deleteMany({ where: { congregationId: congId } })
  await testDb.eventTemplate.deleteMany({ where: { congregationId: congId } })
  await testDb.auditLog.deleteMany({ where: { congregationId: congId } })
  await testDb.userAccount.deleteMany({ where: { congregationId: congId } })
  await testDb.congregation.delete({ where: { id: congId } })
  await testDb.$disconnect()
})

const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  )
const eventCount = () => testDb.event.count({ where: { congregationId: congId } })

describe('« Autre évènement » over whole days (integration)', () => {
  it('creates an all-day event from 00:00 on its first day to 23:59 on the last chosen', async () => {
    const created = await withScope(congId, tx =>
      createFreeformProgramme(
        tx,
        { name: 'Nettoyage du Hall', day: '2027-05-03', wholeDays: true, lastDay: '2027-05-05' },
        ctx(),
      ),
    )
    const event = await testDb.event.findUniqueOrThrow({
      where: { id: created.id },
      select: { name: true, startDate: true, endDate: true, allDay: true },
    })
    expect(event).toEqual({
      name: 'Nettoyage du Hall',
      startDate: combineLocalDateTime('2027-05-03', '00:00', MARTINIQUE),
      endDate: combineLocalDateTime('2027-05-05', '23:59', MARTINIQUE),
      allDay: true,
    })
  })

  it('lasts one day when no last day is sent', async () => {
    const created = await withScope(congId, tx =>
      createFreeformProgramme(tx, { name: 'Une journée', day: '2027-06-10', wholeDays: true }, ctx()),
    )
    const event = await testDb.event.findUniqueOrThrow({
      where: { id: created.id },
      select: { endDate: true, allDay: true },
    })
    expect(event).toEqual({
      endDate: combineLocalDateTime('2027-06-10', '23:59', MARTINIQUE),
      allDay: true,
    })
  })

  it('refuses a last day before the first, naming the field and creating nothing', async () => {
    const before = await eventCount()
    const refusal = await refusalOf(
      withScope(congId, tx =>
        createFreeformProgramme(
          tx,
          { name: 'Erreur', day: '2027-07-10', wholeDays: true, lastDay: '2027-07-09' },
          ctx(),
        ),
      ),
    )
    expect(refusal).toBeInstanceOf(ValidationError)
    expect(refusal).toMatchObject({ field: 'lastDay' })
    expect(await eventCount()).toBe(before)
  })

  it('accepts 31 days and refuses 32, the most one event may last', async () => {
    const day = '2027-08-01'
    const created = await withScope(congId, tx =>
      createFreeformProgramme(
        tx,
        { name: 'Trente et un jours', day, wholeDays: true, lastDay: addDays(day, 30) },
        ctx(),
      ),
    )
    const event = await testDb.event.findUniqueOrThrow({ where: { id: created.id }, select: { endDate: true } })
    expect(event.endDate).toEqual(combineLocalDateTime(addDays(day, 30), '23:59', MARTINIQUE))

    const refusal = await refusalOf(
      withScope(congId, tx =>
        createFreeformProgramme(tx, { name: 'Trop long', day, wholeDays: true, lastDay: addDays(day, 31) }, ctx()),
      ),
    )
    expect(refusal).toMatchObject({ field: 'lastDay' })
  })
})

describe('« Autre évènement » over hours (integration)', () => {
  it('keeps its own day and hours, not all day, and ignores a last day sent with them', async () => {
    const created = await withScope(congId, tx =>
      createFreeformProgramme(
        tx,
        {
          name: 'Conférence',
          day: '2027-09-04',
          wholeDays: false,
          startTime: '09:00',
          endTime: '10:30',
          lastDay: '2027-09-08',
        },
        ctx(),
      ),
    )
    const event = await testDb.event.findUniqueOrThrow({
      where: { id: created.id },
      select: { startDate: true, endDate: true, allDay: true },
    })
    expect(event).toEqual({
      startDate: combineLocalDateTime('2027-09-04', '09:00', MARTINIQUE),
      endDate: combineLocalDateTime('2027-09-04', '10:30', MARTINIQUE),
      allDay: false,
    })
  })
})

describe('« Autre évènement », its format (integration)', () => {
  it('creates the event with the format it is given', async () => {
    const created = await withScope(congId, tx =>
      createFreeformProgramme(
        tx,
        { name: 'Visio', day: '2027-06-10', wholeDays: false, startTime: '10:00', endTime: '11:00', format: 'Remote' },
        ctx(),
      ),
    )
    const event = await testDb.event.findFirstOrThrow({ where: { id: created.id }, select: { format: true } })
    expect(event.format).toBe('Remote')
  })
})
