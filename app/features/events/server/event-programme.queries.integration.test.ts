import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

// The event page's read of a meeting: its parts and its duties, each in its own list, and its schedules. Against the
// database, in a congregation of its own, inside a transaction rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { getEventProgramme } = await import('./event-programme.queries')

class Rollback extends Error {}

interface Fixture {
  db: TransactionClient
  congregationId: number
  eventId: number
  partItemId: number
  dutyItemId: number
}

async function withMeeting(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `programme-read-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const memberId = (
        await tx.member.create({
          data: {
            firstname: 'Luc',
            lastname: 'ROUX',
            phone: 'private-phone',
            address: 'private-address',
            congregationId,
          },
        })
      ).id
      const written = await writeFixtureEvent(
        db,
        congregationId,
        { name: 'Réunion', startDate: new Date('2027-06-10T17:00:00Z'), endDate: new Date('2027-06-10T19:00:00Z') },
        {
          schedules: [{ kind: 'programme' }, { kind: 'duty' }],
          items: [
            { name: 'Discours', kind: 'programme', assigneeId: memberId },
            { name: 'Sono', kind: 'duty', assigneeId: memberId },
          ],
        },
      )
      const [partItemId, dutyItemId] = written.itemIds as [number, number]
      await fn({ db, congregationId, eventId: written.eventId, partItemId, dutyItemId })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('getEventProgramme', () => {
  it('answers null for an event the congregation does not hold', async () => {
    await withMeeting(async ({ db, congregationId }) => {
      expect(await getEventProgramme(db, 2_147_000_000, congregationId)).toBeNull()
    })
  })

  it('lists the parts and the duties of the event, each in its own list', async () => {
    await withMeeting(async ({ db, congregationId, eventId, partItemId, dutyItemId }) => {
      const programme = await getEventProgramme(db, eventId, congregationId)
      expect(programme?.eventParts.map(part => part.id)).toEqual([partItemId])
      expect(programme?.eventServiceParts.map(service => service.id)).toEqual([dutyItemId])
    })
  })

  it('names the schedules the event holds, by their kind', async () => {
    await withMeeting(async ({ db, congregationId, eventId }) => {
      const programme = await getEventProgramme(db, eventId, congregationId)
      expect(programme?.schedules.map(schedule => schedule.kind)).toEqual(expect.arrayContaining(['programme', 'duty']))
    })
  })
  // The page sends this read to whoever may see the programmes.
  it('carries the names of the people assigned, never their record nor a speaker’s contact details', async () => {
    await withMeeting(async ({ db, congregationId, eventId, partItemId }) => {
      const read = () => getEventProgramme(db, eventId, congregationId)
      const named = await read()
      expect(Object.keys(named?.eventParts[0]?.assignee ?? {}).sort()).toEqual(['firstname', 'id', 'lastname'])
      expect(Object.keys(named?.eventServiceParts[0]?.assignee ?? {}).sort()).toEqual(['firstname', 'id', 'lastname'])
      expect(JSON.stringify(named)).not.toContain('private-')

      const speaker = await db.externalSpeaker.create({
        data: {
          name: 'Paul PETIT',
          phone: 'private-phone',
          email: 'private-email',
          notes: 'private-notes',
          congregationId,
        },
      })
      const to = { assigneeId: null, externalSpeakerId: speaker.id }
      await db.item.update({ where: { id: partItemId }, data: to })
      await db.itemRoom.updateMany({ where: { itemId: partItemId }, data: to })
      const given = await read()
      expect(given?.eventParts[0]?.externalSpeaker?.name).toBe('Paul PETIT')
      expect(JSON.stringify(given)).not.toContain('private-')
    })
  })
})
