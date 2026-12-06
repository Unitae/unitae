import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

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

const { reorderServiceAssignments, reorderTemplateServices } = await import('./reorder-services.server')

const ts = Date.now()
let congregationId: number
let eventId: number
let templateId: number
let eventServices: number[]
let otherEventService: number
let templateServices: number[]
let otherTemplateService: number

beforeAll(async () => {
  congregationId = (
    await testDb.congregation.create({
      data: { name: `Reorder services ${ts}`, slug: `reorder-services-${ts}`, active: true },
    })
  ).id

  await withScope(congregationId, async tx => {
    const day = new Date('2026-11-19T18:00:00Z')
    const event = (name: string, items: { name: string; order: number }[]) =>
      writeFixtureEvent(
        tx,
        congregationId,
        { name, startDate: day, endDate: day },
        { schedules: [{ kind: 'duty' }], items: items.map(item => ({ ...item, kind: 'duty' as const })) },
      )
    const written = await event(
      'This event',
      ['Sono', 'Estrade', 'Accueil'].map((name, index) => ({ name, order: index * 5 })),
    )
    eventId = written.eventId
    eventServices = written.itemIds
    otherEventService = (await event('Other event', [{ name: 'Elsewhere', order: 0 }])).itemIds[0]

    // A kind's services are the items of its duty schedule template.
    const template = (key: string) =>
      tx.eventTemplate.create({ data: { name: key, key: `${key}-${ts}`, congregationId } }).then(row => row.id)
    const dutyTemplate = async (kindId: number, name: string) =>
      (
        await tx.scheduleTemplate.create({
          data: {
            name: null,
            key: name,
            kind: 'duty',
            congregationId,
            eventKinds: { create: { eventKindId: kindId, order: 0, congregationId } },
          },
        })
      ).id
    templateId = await template('this')
    const otherTemplateId = await template('other')
    const thisDuties = await dutyTemplate(templateId, 'services')
    templateServices = []
    for (const [index, name] of ['Sono', 'Estrade', 'Accueil'].entries()) {
      const item = await tx.templateItem.create({
        data: { name, key: name.toLowerCase(), order: index * 5, scheduleTemplateId: thisDuties, congregationId },
      })
      templateServices.push(item.id)
    }
    const otherDuties = await dutyTemplate(otherTemplateId, 'other-services')
    otherTemplateService = (
      await tx.templateItem.create({
        data: { name: 'Elsewhere', key: 'elsewhere', order: 0, scheduleTemplateId: otherDuties, congregationId },
      })
    ).id
  })
})

afterAll(async () => {
  if (congregationId) {
    await withScope(congregationId, async tx => {
      await tx.event.deleteMany({})
      await tx.templateItem.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.eventTemplate.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id: congregationId } })
  }
  await testDb.$disconnect()
})

/** Sono, Estrade, Accueil at 0, 5, 10 before each test: every test starts from the same order. */
beforeEach(async () => {
  await withScope(congregationId, async tx => {
    for (const [index, id] of eventServices.entries()) {
      await tx.item.update({ where: { id }, data: { order: index * 5 } })
    }
    for (const [index, id] of templateServices.entries()) {
      await tx.templateItem.update({ where: { id_congregationId: { id, congregationId } }, data: { order: index * 5 } })
    }
  })
})

/** The orders of these three services, in the order they were created. */
const eventOrder = () =>
  withScope(congregationId, tx =>
    tx.item.findMany({ where: { eventId }, orderBy: { id: 'asc' }, select: { order: true } }),
  ).then(rows => rows.map(row => row.order))
const templateOrder = () =>
  withScope(congregationId, tx =>
    tx.templateItem.findMany({
      where: { scheduleTemplate: { eventKinds: { some: { eventKindId: templateId } } } },
      orderBy: { id: 'asc' },
      select: { order: true },
    }),
  ).then(rows => rows.map(row => row.order))

// The routes authorise the caller on one event or template; the ids come from the request. A service of another event
// or template must not move on the strength of that check, and a list that leaves one of this event's services out, or
// names one twice, would leave services tied: in every case nothing moves. Each refused list puts Accueil first, so
// writing it would show.
describe('reorderServiceAssignments', () => {
  it("puts the event's services in the given order", async () => {
    const [sono, estrade, accueil] = eventServices
    const done = await withScope(congregationId, tx =>
      reorderServiceAssignments(tx, congregationId, eventId, [accueil, sono, estrade]),
    )
    expect(done).toBe(true)
    expect(await eventOrder()).toEqual([5, 10, 0])
  })

  it('refuses, moving nothing, when a service of another event is among the ids', async () => {
    const [sono, estrade, accueil] = eventServices
    const done = await withScope(congregationId, tx =>
      reorderServiceAssignments(tx, congregationId, eventId, [accueil, otherEventService, sono, estrade]),
    )
    expect(done).toBe(false)
    expect(await eventOrder()).toEqual([0, 5, 10])
  })

  it('refuses, moving nothing, a list that leaves one of the services out, names one twice or is not ids', async () => {
    const [sono, estrade, accueil] = eventServices
    const results = []
    for (const orderedIds of [
      [accueil, estrade],
      [accueil, sono, sono],
      [String(accueil), sono, estrade],
    ]) {
      results.push(
        await withScope(congregationId, tx =>
          reorderServiceAssignments(tx, congregationId, eventId, orderedIds as number[]),
        ),
      )
    }
    expect(results).toEqual([false, false, false])
    expect(await eventOrder()).toEqual([0, 5, 10])
  })
})

// A meeting may hold several duties schedules, each with its responsible (user, 2026-11-27): one schedule's services
// move alone, the others' stay; that list must be the whole schedule, as the event's must be the whole event.
describe('reorderServiceAssignments within one duties schedule', () => {
  it('puts one schedule’s services in order, leaving the other schedule’s, and refuses a partial list', async () => {
    const [sono, estrade, accueil] = eventServices
    const first = await withScope(congregationId, async tx => {
      const row = await tx.item.findUniqueOrThrow({ where: { id: sono }, select: { scheduleId: true } })
      return row.scheduleId as number
    })
    const second = await withScope(congregationId, async tx => {
      const id = (
        await tx.schedule.create({ data: { eventId, kind: 'duty', order: 2, name: 'Visio', congregationId } })
      ).id
      await tx.item.update({ where: { id: accueil }, data: { scheduleId: id } })
      return id
    })
    try {
      const run = (ids: number[], scheduleId: number | null) =>
        withScope(congregationId, tx => reorderServiceAssignments(tx, congregationId, eventId, ids, scheduleId))
      const results = {
        partial: await run([estrade], first),
        other: await run([estrade, sono, accueil], first),
        withoutSchedule: await run([estrade, sono], null),
        whole: await run([estrade, sono], first),
      }
      expect(results).toEqual({ partial: false, other: false, withoutSchedule: false, whole: true })
      // Sono after Estrade; Accueil, of the other schedule, where it was.
      expect(await eventOrder()).toEqual([5, 0, 10])
    } finally {
      await withScope(congregationId, async tx => {
        await tx.item.update({ where: { id: accueil }, data: { scheduleId: first } })
        await tx.schedule.delete({ where: { id: second } })
      })
    }
  })
})

describe('reorderTemplateServices', () => {
  it("puts the template's services in the given order", async () => {
    const [sono, estrade, accueil] = templateServices
    const done = await withScope(congregationId, tx =>
      reorderTemplateServices(tx, congregationId, templateId, [estrade, accueil, sono]),
    )
    expect(done).toBe(true)
    expect(await templateOrder()).toEqual([10, 0, 5])
  })

  it('refuses, moving nothing, when a service of another template is among the ids', async () => {
    const [sono, estrade, accueil] = templateServices
    const done = await withScope(congregationId, tx =>
      reorderTemplateServices(tx, congregationId, templateId, [accueil, sono, estrade, otherTemplateService]),
    )
    expect(done).toBe(false)
    expect(await templateOrder()).toEqual([0, 5, 10])
  })

  it('refuses, moving nothing, a list that leaves one of the services out or names one twice', async () => {
    const [sono, estrade, accueil] = templateServices
    const results = []
    for (const orderedIds of [
      [accueil, estrade],
      [accueil, sono, sono],
    ]) {
      results.push(
        await withScope(congregationId, tx => reorderTemplateServices(tx, congregationId, templateId, orderedIds)),
      )
    }
    expect(results).toEqual([false, false])
    expect(await templateOrder()).toEqual([0, 5, 10])
  })
})
