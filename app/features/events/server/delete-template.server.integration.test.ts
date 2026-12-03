import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import {
  inCongregation as inOwnCongregation,
  NOW,
  noticesOf,
  PARIS,
  type Stoppable,
  stoppable,
  type Tx,
  waitingAssigned,
} from '~/tests/fixtures/stoppable-repetition'

const audited = vi.hoisted(() => [] as { action: string; entityId: number; metadata?: unknown }[])
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: (entry: { action: string; entityId: number; metadata?: unknown }) => audited.push(entry),
}))

// Deleting an event kind takes its events, past ones included, its repetitions, and the schedule templates only it uses,
// with every item in them: its own rows, and those a template holds under no kind (written from « Modèles de planning »,
// 6b-1). A template another kind uses stays, with the kind's rows in it, which become the template's own (6b-2). Counts
// block it (D67, D79). In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { deleteTemplate } = await import('./delete-template.server')
const { endRepetition } = await import('./end-repetition.server')
const { kindDeletion } = await import('./kind-deletion.queries')

class Rollback extends Error {}

beforeEach(() => {
  audited.length = 0
})
afterAll(async () => {
  await testDb.$disconnect()
})

const inCongregation = <T>(fn: (tx: Tx, congregationId: number) => Promise<T>) => inOwnCongregation(testDb, fn)
const remove = (tx: Tx, f: Stoppable, kind = f.kind) =>
  deleteTemplate(tx, kind, { congregationId: f.congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW })
const preview = (tx: Tx, f: Stoppable) =>
  kindDeletion(tx, f.kind, { congregationId: f.congregationId, timeZone: PARIS, now: NOW })

/** Of the fixture's kind: one gone by, one untouched to come, one prepared with Julien, one changed on its own. */
async function events(f: Stoppable) {
  return {
    past: await f.event('2026-11-25'),
    untouched: await f.event('2026-12-09'),
    prepared: await f.event('2026-12-16', { assignee: f.julien.member }),
    own: await f.event('2026-12-23'),
  }
}

describe('deleteTemplate, on a kind with events', () => {
  it('takes them all with their schedules, past and changed on their own, and its repetitions', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const made = await events(f)
      await tx.item.update({ where: { id: made.prepared.item }, data: { name: 'Conducteur et lecteur' } })
      await tx.event.update({ where: { id: made.own.id }, data: { changedOnce: true } })
      const other = await tx.eventTemplate.create({ data: { name: 'Autre', key: 'autre', congregationId } })
      const kept = await tx.event.create({
        data: { name: 'Autre', templateId: other.id, startDate: NOW, endDate: NOW, congregationId },
      })
      // Another kind's counts are no reason to keep this one.
      await tx.attendance.create({ data: { eventId: kept.id, inPerson: 10, congregationId } })
      const seen = await preview(tx, f)
      const result = await remove(tx, f)
      return {
        f,
        kept: kept.id,
        seen,
        result,
        events: (await tx.event.findMany({ select: { id: true } })).map(event => event.id),
        schedules: await tx.schedule.count({ where: { congregationId } }),
        items: await tx.item.count({ where: { congregationId } }),
        rules: await tx.recurrenceRule.count({ where: { congregationId } }),
        kinds: (await tx.eventTemplate.findMany({ select: { name: true } })).map(kind => kind.name),
      }
    })
    expect(o.seen).toEqual({
      counted: 0,
      coming: 3,
      prepared: 2,
      past: 1,
      repetitions: 1,
      scheduleTemplates: 1,
      told: 2,
    })
    expect(o.result).toEqual({ ok: true, name: 'Prédication' })
    expect(o.events).toEqual([o.kept])
    expect([o.schedules, o.items, o.rules]).toEqual([0, 0, 0])
    expect(o.kinds).toEqual(['Autre'])
    expect(audited).toEqual([
      expect.objectContaining({
        action: 'event_template.deleted',
        entityId: o.f.kind,
        metadata: { name: 'Prédication', coming: 3, past: 1, repetitions: 1 },
      }),
    ])
  })

  it('is refused while an event has counts, deleting nothing; an emptied count does not block it', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const made = await events(f)
      await tx.attendance.create({ data: { eventId: made.past.id, inPerson: 0, congregationId } })
      const seen = await preview(tx, f)
      const refused = await remove(tx, f)
      const left = await tx.event.count({ where: { templateId: f.kind } })
      await tx.attendance.updateMany({ where: { eventId: made.past.id }, data: { inPerson: null } })
      return { seen, refused, left, result: await remove(tx, f), rules: await tx.recurrenceRule.count() }
    })
    expect(o.seen?.counted).toBe(1)
    expect(o.refused).toEqual({ ok: false, reason: 'counted', eventCount: 1 })
    expect(o.left).toBe(4)
    expect(o.result).toEqual({ ok: true, name: 'Prédication' })
    expect(o.rules).toBe(0)
  })

  it('tells each person once the dates of their published assignments to come', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await events(f)
      const waiting = await f.event('2026-12-30', { assignee: f.julien.member })
      await waitingAssigned(tx, congregationId, { type: 'Item', id: waiting.item }, f.julien.account)
      await remove(tx, f)
      return { f, notices: await noticesOf(tx), cancelled: await noticesOf(tx, 'cancelled') }
    })
    const datesTo = (account: number) =>
      o.notices
        .filter(notice => notice.recipientId === account)
        .map(notice => notice.payload.assignments.map((each: { date: string }) => each.date))
    expect(o.notices.map(notice => notice.payload.eventName)).toEqual(['Prédication', 'Prédication'])
    expect(datesTo(o.f.alain.account)).toEqual([['mer. 9 déc. 09:30', 'mer. 23 déc. 09:30']])
    expect(datesTo(o.f.julien.account)).toEqual([['mer. 16 déc. 09:30']])
    expect(o.cancelled.map(notice => notice.type)).toEqual(['programme.assignment.assigned'])
  })

  it('announces its repetitions no more, one in force among them', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: f.rule }, f.alain.account)
      const seen = await preview(tx, f)
      await remove(tx, f)
      return { seen, notices: await noticesOf(tx), cancelled: await noticesOf(tx, 'cancelled') }
    })
    expect(o.seen).toMatchObject({ repetitions: 1, told: 0 })
    expect(o.notices).toEqual([])
    expect(o.cancelled.map(notice => notice.type)).toEqual(['programme.assignment.assigned'])
  })

  it('says it all in one notice to someone about to be told of one of its repetitions', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await f.event('2026-12-30')
      await f.event('2026-12-09')
      await endRepetition(tx, f.rule, '2026-12-20', { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW })
      await remove(tx, f)
      return (await noticesOf(tx)).map(notice => notice.payload.assignments.map((each: { date: string }) => each.date))
    })
    expect(o).toEqual([['mer. 30 déc. 09:30', 'mer. 9 déc. 09:30']])
  })

  it('refuses a built-in kind, and one that is not the congregation’s', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const builtIn = await tx.eventTemplate.create({
        data: { name: 'Autre évènement', key: 'freeform', congregationId },
      })
      const other = await deleteTemplate(tx, f.kind, {
        congregationId: congregationId + 1_000_000,
        actorId: f.actorId,
        timeZone: PARIS,
        now: NOW,
      })
      return { builtIn: await remove(tx, f, builtIn.id), other, left: await tx.eventTemplate.count() }
    })
    expect(o.builtIn).toEqual({ ok: false, reason: 'system' })
    expect(o.other).toEqual({ ok: false, reason: 'not-found' })
    expect(o.left).toBe(2)
  })
})

describe('deleteTemplate, on its schedule templates', () => {
  it('takes the templates only the type uses, with the items they hold under no kind, and leaves a shared one', async () => {
    let read: Record<string, unknown> | undefined
    try {
      await testDb.$transaction(
        async tx => {
          const stamp = `delete-kind-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
          const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
          await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
          const db = tx as unknown as TransactionClient
          const actorId = (
            await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
          ).id
          const kind = (name: string) =>
            tx.eventTemplate.create({ data: { name, key: `${stamp}-${name}`, congregationId } })
          const gone = await kind('Partant')
          const other = await kind('Restant')
          const own = await tx.scheduleTemplate.create({ data: { name: 'Propre', kind: 'programme', congregationId } })
          const shared = await tx.scheduleTemplate.create({ data: { name: 'Partagé', kind: 'duty', congregationId } })
          await tx.eventKindScheduleTemplate.createMany({
            data: [
              { eventKindId: gone.id, scheduleTemplateId: own.id, congregationId },
              { eventKindId: gone.id, scheduleTemplateId: shared.id, congregationId },
              { eventKindId: other.id, scheduleTemplateId: shared.id, congregationId },
            ],
          })
          await tx.templatePart.create({
            data: {
              name: 'Du type',
              section: '',
              track: '',
              order: 0,
              templateId: gone.id,
              scheduleTemplateId: own.id,
              congregationId,
            },
          })
          await tx.templatePart.create({
            data: { name: 'Du modèle', section: '', track: '', order: 1, scheduleTemplateId: own.id, congregationId },
          })
          // Filed under the type going, in a template another type still uses (seeded rows are filed under their type).
          await tx.templateServicePart.create({
            data: { name: 'Zoom', key: 'zoom', templateId: gone.id, scheduleTemplateId: shared.id, congregationId },
          })

          const result = await deleteTemplate(db, gone.id, { congregationId, actorId, timeZone: PARIS, now: NOW })
          read = {
            ok: (result as { ok?: boolean }).ok,
            templates: (await tx.scheduleTemplate.findMany({ where: { congregationId }, select: { name: true } })).map(
              each => each.name,
            ),
            parts: await tx.templatePart.count({ where: { congregationId } }),
            services: await tx.templateServicePart.count({ where: { congregationId } }),
          }
          throw new Rollback()
        },
        { timeout: 30_000 },
      )
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    expect(read).toEqual({ ok: true, templates: ['Partagé'], parts: 0, services: 1 })
  })
})
