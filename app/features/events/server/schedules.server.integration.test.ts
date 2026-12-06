import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { deleteEventSchedules, eventScheduleId, eventSchedulesOf } = await import('./schedules.server')
const { upsertTemplatePart, upsertTemplateServicePart } = await import('./template-items.server')

class Rollback extends Error {}

interface Fixture {
  db: TransactionClient
  congregationId: number
  /** A template with `parts` parts and `services` services. */
  template: (name: string, items: { parts?: number; services?: number; key?: string }) => Promise<number>
  event: (templateId: number | null) => Promise<number>
  /** The template's schedule template of that kind, made by the writers of its items. */
  scheduleTemplateOf: (templateId: number, kind: string) => Promise<number | null>
  schedules: (eventId: number) => Promise<
    {
      id: number
      kind: string
      name: string | null
      key: string | null
      status: string
      scheduleTemplateId: number | null
    }[]
  >
}

/** Runs `fn` in a congregation of its own, inside a transaction that is rolled back. */
async function inCongregation(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `sched-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      let counter = 0
      const db = tx as unknown as TransactionClient
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      await fn({
        db,
        congregationId,
        // The writers of the items file each one in its kind's schedule template, made when missing.
        template: async (name, { parts = 0, services = 0, key }) => {
          const template = await tx.eventTemplate.create({
            data: { name, key: key ?? `${stamp}-${counter++}`, congregationId },
          })
          for (let i = 0; i < parts; i++) {
            await upsertTemplatePart(
              db,
              template.id,
              { name: 'Partie', section: '', track: '', order: i, durationMin: 30, allowExternalSpeaker: false },
              congregationId,
              actorId,
            )
          }
          for (let i = 0; i < services; i++) {
            await upsertTemplateServicePart(
              db,
              template.id,
              { name: 'Sono', key: `${stamp}-s${counter++}`, allowedRoleIds: [] },
              congregationId,
              actorId,
            )
          }
          return template.id
        },
        event: async templateId =>
          (
            await tx.event.create({
              data: {
                name: 'Réunion',
                startDate: new Date('2027-03-02T17:00:00Z'),
                endDate: new Date('2027-03-02T19:00:00Z'),
                templateId,
                congregationId,
              },
            })
          ).id,
        scheduleTemplateOf: async (templateId, kind) =>
          (
            await tx.eventKindScheduleTemplate.findFirst({
              where: { eventKindId: templateId, scheduleTemplate: { kind } },
            })
          )?.scheduleTemplateId ?? null,
        schedules: eventId =>
          tx.schedule.findMany({
            where: { eventId },
            select: { id: true, kind: true, name: true, key: true, status: true, scheduleTemplateId: true },
            orderBy: { order: 'asc' },
          }),
      })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('eventScheduleId', () => {
  it("makes an event's first schedule from its template's, as a draft, once (author rule, 2026-12-06)", async () => {
    await inCongregation(async ({ db, congregationId, template, event, scheduleTemplateOf, schedules }) => {
      const midweek = await template('Réunion de semaine', { parts: 2, services: 1 })
      const draft = await event(midweek)

      const id = await eventScheduleId(db, draft, ScheduleKind.Programme, congregationId)
      const again = await eventScheduleId(db, draft, ScheduleKind.Programme, congregationId)

      expect(again).toBe(id)
      expect(await schedules(draft)).toEqual([
        {
          id,
          kind: 'programme',
          name: 'Réunion de semaine',
          key: null,
          status: 'draft',
          scheduleTemplateId: await scheduleTemplateOf(midweek, 'programme'),
        },
      ])
    })
  })

  it('starts every schedule added beside another as a draft (author rule, 2026-12-06)', async () => {
    await inCongregation(async ({ db, congregationId, template, event, schedules }) => {
      const midweek = await template('Réunion de semaine', { parts: 2, services: 1 })
      const draft = await event(midweek)
      await eventScheduleId(db, draft, ScheduleKind.Duty, congregationId)

      await eventScheduleId(db, draft, ScheduleKind.Programme, congregationId)

      expect(await schedules(draft)).toMatchObject([
        { kind: 'programme', status: 'draft' },
        { kind: 'duty', status: 'draft' },
      ])
    })
  })

  it("makes the duties from the template's, unnamed, after the programme", async () => {
    await inCongregation(async ({ db, congregationId, template, event, scheduleTemplateOf, schedules }) => {
      const midweek = await template('Réunion de semaine', { parts: 1, services: 2 })
      const draft = await event(midweek)

      await eventScheduleId(db, draft, ScheduleKind.Duty, congregationId)
      await eventScheduleId(db, draft, ScheduleKind.Programme, congregationId)

      expect(await schedules(draft)).toMatchObject([
        { kind: 'programme', status: 'draft' },
        {
          kind: 'duty',
          name: null,
          key: 'services',
          status: 'draft',
          scheduleTemplateId: await scheduleTemplateOf(midweek, 'duty'),
        },
      ])
    })
  })

  it('makes a schedule from no template when the event has none of that kind to make it from', async () => {
    await inCongregation(async ({ db, congregationId, template, event, schedules }) => {
      const weekend = await template('Réunion de week-end', { parts: 1 })
      const freeform = await template('Autre évènement', { key: 'freeform' })
      const onWeekend = await event(weekend)
      const other = await event(freeform)
      const orphan = await event(null)

      await eventScheduleId(db, onWeekend, ScheduleKind.Duty, congregationId)
      await eventScheduleId(db, other, ScheduleKind.Programme, congregationId)
      await eventScheduleId(db, orphan, ScheduleKind.Programme, congregationId)

      expect(await schedules(onWeekend)).toMatchObject([
        { kind: 'duty', name: null, key: 'services', scheduleTemplateId: null },
      ])
      expect(await schedules(other)).toMatchObject([
        { kind: 'programme', name: null, key: 'programme', scheduleTemplateId: null },
      ])
      expect(await schedules(orphan)).toMatchObject([
        { kind: 'programme', name: null, key: 'programme', scheduleTemplateId: null },
      ])
    })
  })
})

describe('eventSchedulesOf', () => {
  it('gives a bare event every schedule an action brings, as drafts alike (author rule, 2026-12-06)', async () => {
    await inCongregation(async ({ db, congregationId, template, event, schedules }) => {
      const midweek = await template('Réunion de semaine', { parts: 1, services: 1 })
      const bare = await event(midweek)

      const ids = await eventSchedulesOf(db, bare, [ScheduleKind.Programme, ScheduleKind.Duty], congregationId)

      expect(await schedules(bare)).toMatchObject([
        { id: ids.programme, kind: 'programme', status: 'draft' },
        { id: ids.duty, kind: 'duty', status: 'draft' },
      ])
    })
  })

  it('gives a bare draft event drafts', async () => {
    await inCongregation(async ({ db, congregationId, template, event, schedules }) => {
      const midweek = await template('Réunion de semaine', { parts: 1, services: 1 })
      const draft = await event(midweek)
      await eventSchedulesOf(db, draft, [ScheduleKind.Programme, ScheduleKind.Duty], congregationId)
      expect((await schedules(draft)).map(schedule => schedule.status)).toEqual(['draft', 'draft'])
    })
  })

  it('gives null for a kind not asked for', async () => {
    await inCongregation(async ({ db, congregationId, template, event }) => {
      const midweek = await template('Réunion de semaine', { parts: 1 })
      const ids = await eventSchedulesOf(db, await event(midweek), [ScheduleKind.Programme], congregationId)
      expect(ids.duty).toBeNull()
      expect(ids.programme).toEqual(expect.any(Number))
    })
  })

  it('starts as drafts the schedules it adds beside one the event holds', async () => {
    await inCongregation(async ({ db, congregationId, template, event, schedules }) => {
      const midweek = await template('Réunion de semaine', { parts: 1, services: 1 })
      const held = await event(midweek)
      await eventScheduleId(db, held, ScheduleKind.Duty, congregationId)

      await eventSchedulesOf(db, held, [ScheduleKind.Programme, ScheduleKind.Duty], congregationId)

      expect(await schedules(held)).toMatchObject([
        { kind: 'programme', status: 'draft' },
        { kind: 'duty', status: 'draft' },
      ])
    })
  })
})

describe('eventScheduleId at the same moment', () => {
  it('gives an event one schedule of a kind when two writers ask for it together', async () => {
    const stamp = `race-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
    const congregationId = (await testDb.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
    const scoped = <T>(fn: (db: TransactionClient) => Promise<T>) =>
      testDb.$transaction(async tx => {
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        return fn(tx as unknown as TransactionClient)
      })
    try {
      const eventId = await scoped(async db => {
        const template = await db.eventTemplate.create({ data: { name: 'Réunion', key: stamp, congregationId } })
        const event = await db.event.create({
          data: {
            name: 'Réunion',
            startDate: new Date('2027-03-02T17:00:00Z'),
            endDate: new Date('2027-03-02T19:00:00Z'),
            templateId: template.id,
            congregationId,
          },
        })
        return event.id
      })

      const ids = await Promise.all(
        [1, 2].map(() =>
          scoped(async db => {
            const id = await eventScheduleId(db, eventId, ScheduleKind.Duty, congregationId)
            // Holds the transaction open a moment, as a write that follows would.
            await db.$executeRawUnsafe('SELECT pg_sleep(0.2)')
            return id
          }),
        ),
      )

      expect(ids[0]).toBe(ids[1])
      expect(await scoped(db => db.schedule.count({ where: { eventId } }))).toBe(1)
    } finally {
      await scoped(async db => {
        await db.schedule.deleteMany({ where: { congregationId } })
        await db.event.deleteMany({ where: { congregationId } })
        await db.eventTemplate.deleteMany({ where: { congregationId } })
      })
      await testDb.congregation.delete({ where: { id: congregationId } })
    }
  })
})

describe('eventScheduleId on an event that is not there', () => {
  it("refuses another congregation's event and makes nothing", async () => {
    await inCongregation(async ({ db, congregationId, template, event }) => {
      const foreign = await event(await template('Réunion', { parts: 1 }))
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId + 1_000_000)}'`)

      await expect(eventScheduleId(db, foreign, ScheduleKind.Programme, congregationId + 1_000_000)).rejects.toThrow(
        NotFoundError,
      )
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      expect(await db.schedule.count({ where: { eventId: foreign } })).toBe(0)
    })
  })
})

describe('deleteEventSchedules', () => {
  it("deletes the events' schedules with the items inside, and leaves the events", async () => {
    await inCongregation(async ({ db, congregationId, template, event, schedules }) => {
      const midweek = await template('Réunion de semaine', { parts: 1 })
      const gone = await event(midweek)
      const kept = await event(midweek)
      const goneSchedule = await eventScheduleId(db, gone, ScheduleKind.Programme, congregationId)
      await eventScheduleId(db, kept, ScheduleKind.Programme, congregationId)
      await db.item.create({
        data: { eventId: gone, scheduleId: goneSchedule, name: 'Discours', congregationId },
      })

      await deleteEventSchedules(db, [gone], congregationId)

      expect(await schedules(gone)).toEqual([])
      expect(await db.item.count({ where: { eventId: gone } })).toBe(0)
      expect(await schedules(kept)).toHaveLength(1)
      expect(await db.event.count({ where: { id: gone } })).toBe(1)
    })
  })
})

describe('schedules and tenants', () => {
  it("never shows a congregation another one's schedules", async () => {
    await inCongregation(async ({ db, congregationId, template, event }) => {
      const midweek = await template('Réunion de semaine', { parts: 1 })
      await eventScheduleId(db, await event(midweek), ScheduleKind.Programme, congregationId)
      expect(await db.schedule.count()).toBe(1)

      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId + 1_000_000)}'`)
      expect(await db.schedule.count()).toBe(0)
    })
  })
})
