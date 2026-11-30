import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { settleFixtureSchedules } from '~/tests/helpers/settle-fixture-schedules'

// « À traiter » reminds a person of their own part or service in the next three days, whatever the event's type (user,
// 2026-11-30): a duty at field service counts as much as a part at a meeting, though only the meeting shows as
// « Prochaine réunion ». Against the database, in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { getImminentAssignments } = await import('./get-imminent-assignments.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

const DAY = 86_400_000

interface Fixture {
  db: TransactionClient
  congregationId: number
  memberId: number
  kind: (attendanceKind: string) => Promise<number>
  event: (
    name: string,
    inDays: number,
    templateId: number,
    options?: { status?: string; allDayFor?: number },
  ) => Promise<number>
  part: (eventId: number, name: string) => Promise<void>
  duty: (eventId: number, name: string) => Promise<void>
}

async function inCongregation(fn: (f: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const db = tx as unknown as TransactionClient
      const stamp = `imminent-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await db.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const memberId = (await db.member.create({ data: { firstname: 'Paul', lastname: 'MARTIN', congregationId } })).id
      await fn({
        db,
        congregationId,
        memberId,
        kind: async attendanceKind =>
          (
            await db.eventTemplate.create({
              data: { name: attendanceKind, key: `${attendanceKind}-${stamp}`, attendanceKind, congregationId },
            })
          ).id,
        event: async (
          name,
          inDays,
          templateId,
          { status = 'released', allDayFor }: { status?: string; allDayFor?: number } = {},
        ) => {
          const startDate = new Date(Date.now() + inDays * DAY)
          if (allDayFor != null) startDate.setHours(0, 0, 0, 0)
          const endDate = new Date(startDate.getTime() + (allDayFor == null ? 2 * 3_600_000 : allDayFor * DAY - 1))
          const allDay = allDayFor != null
          return (
            await db.event.create({ data: { name, startDate, endDate, allDay, status, templateId, congregationId } })
          ).id
        },
        part: async (eventId, name) => {
          await db.eventPart.create({ data: { name, eventId, assigneeId: memberId, congregationId } })
        },
        duty: async (eventId, name) => {
          await db.eventServicePart.create({ data: { name, eventId, assigneeId: memberId, congregationId } })
        },
      })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('getImminentAssignments', () => {
  it('reminds of a duty at an event not counted in attendance, within three days', async () => {
    await inCongregation(async ({ db, congregationId, memberId, kind, event, duty }) => {
      const fieldService = await event('Prédication', 1, await kind('none'))
      await duty(fieldService, 'Accueil')
      await settleFixtureSchedules(db, congregationId)
      const imminent = await getImminentAssignments(db, memberId, congregationId)
      expect(imminent.service).toMatchObject({ name: 'Accueil', eventName: 'Prédication' })
      expect(imminent.part).toBeNull()
    })
  })

  it('reminds of a part at a counted meeting, within three days', async () => {
    await inCongregation(async ({ db, congregationId, memberId, kind, event, part }) => {
      const meeting = await event('Réunion de semaine', 2, await kind('midweek'))
      await part(meeting, 'Lecture de la Bible')
      await settleFixtureSchedules(db, congregationId)
      const imminent = await getImminentAssignments(db, memberId, congregationId)
      expect(imminent.part).toMatchObject({ name: 'Lecture de la Bible', eventName: 'Réunion de semaine' })
      // No board document shows the programme here: the board itself.
      expect(imminent.part?.link).toBe('/board')
    })
  })

  it('takes the soonest across events, and leaves out what is past, further than three days or still a draft', async () => {
    await inCongregation(async ({ db, congregationId, memberId, kind, event, part, duty }) => {
      const midweek = await kind('midweek')
      const past = await event('Réunion passée', -1, midweek)
      await part(past, 'Discours passé')
      await duty(past, 'Sono passée')
      const later = await event('Réunion lointaine', 5, midweek)
      await part(later, 'Discours lointain')
      await duty(later, 'Sono lointaine')
      const draft = await event('Brouillon', 1, midweek, { status: 'draft' })
      await part(draft, 'Partie en brouillon')
      await duty(draft, 'Sono en brouillon')
      const second = await event('Réunion du surlendemain', 2, await kind('none'))
      await part(second, 'Discours du surlendemain')
      const first = await event('Réunion du lendemain', 1, midweek)
      await part(first, 'Discours du lendemain')
      await settleFixtureSchedules(db, congregationId)
      const imminent = await getImminentAssignments(db, memberId, congregationId)
      expect(imminent.part?.name).toBe('Discours du lendemain')
      expect(imminent.service).toBeNull()
    })
  })

  it('reminds of a duty at an event of whole days under way, until its last day is over (D14)', async () => {
    await inCongregation(async ({ db, congregationId, memberId, kind, event, duty }) => {
      const cleaning = await event('Semaine de nettoyage', -1, await kind('none'), { allDayFor: 3 })
      await duty(cleaning, 'Coordination')
      await settleFixtureSchedules(db, congregationId)
      const imminent = await getImminentAssignments(db, memberId, congregationId)
      expect(imminent.service).toMatchObject({ name: 'Coordination', eventName: 'Semaine de nettoyage' })
    })
  })
})
