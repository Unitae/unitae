import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

// A person given or taken off a part or a duty by hand writes one assignment entry per holder that changed; a refused
// assignment writes none. The entries are written in the same transaction as the change, so a rolled-back write leaves
// none behind. Against the database, in a congregation of its own, inside a transaction rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { assignPart, unassignPart, assignServicePart, unassignServicePart } = await import(
  './event-part-assignments.server'
)
const { giveDuty } = await import('./service-assignee.server')

class Rollback extends Error {}

const ASSIGNED = 'event.assignment.assigned'
const UNASSIGNED = 'event.assignment.unassigned'

interface Fixture {
  db: TransactionClient
  congregationId: number
  actorId: number
  luc: number
  marc: number
  speaker: number
  group: number
  partId: number
  dutyId: number
}

async function withMeeting(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `assign-audit-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      const member = async (firstname: string, lastname: string) =>
        (await tx.member.create({ data: { firstname, lastname, congregationId } })).id
      const luc = await member('Luc', 'ROUX')
      const marc = await member('Marc', 'DUPONT')
      const overseer = await member('Anne', 'LEROY')
      const group = (
        await tx.publisherGroup.create({
          data: { name: 'Group 3', adress: '', responsibleId: overseer, congregationId },
        })
      ).id
      const speaker = (await tx.externalSpeaker.create({ data: { name: 'Visiting speaker', congregationId } })).id
      const role = (await tx.role.create({ data: { key: `speakers-${stamp}`, name: 'Speakers', congregationId } })).id
      for (const memberId of [luc, marc, overseer]) {
        await tx.memberRoleAssignment.create({ data: { memberId, roleId: role, congregationId } })
      }
      const written = await writeFixtureEvent(
        db,
        congregationId,
        {
          name: 'Midweek meeting',
          startDate: new Date('2027-06-03T17:00:00Z'),
          endDate: new Date('2027-06-03T19:00:00Z'),
        },
        {
          schedules: [{ kind: 'programme' }, { kind: 'duty' }],
          items: [
            {
              name: 'Talk',
              kind: 'programme',
              allowExternalSpeaker: true,
              allowedRoles: [
                { roleId: role, slot: 'main' },
                { roleId: role, slot: 'second' },
              ],
            },
            {
              name: 'Sound',
              kind: 'duty',
              allowsGroup: true,
              allowsText: true,
              allowedRoles: [{ roleId: role, slot: 'main' }],
            },
          ],
        },
      )
      const [partId, dutyId] = written.itemIds as [number, number]
      await fn({ db, congregationId, actorId, luc, marc, speaker, group, partId, dutyId })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

afterAll(async () => {
  await testDb.$disconnect()
})

const entriesOf = (db: TransactionClient, congregationId: number, action: string) =>
  db.auditLog.findMany({
    where: { congregationId, action },
    orderBy: { id: 'asc' },
    select: { action: true, entityType: true, entityId: true, actorId: true, metadata: true },
  })

const metadataOf = (entry: { metadata: string | null }) => JSON.parse(String(entry.metadata)) as Record<string, unknown>

describe('a person given or taken off a part by hand', () => {
  it('writes one entry naming the part, its event and the speaker given it', async () => {
    await withMeeting(async ({ db, congregationId, actorId, luc, partId }) => {
      const result = await assignPart(db, partId, luc, null, null, 'Topic', congregationId, actorId)
      expect(result).not.toHaveProperty('error')

      const entries = await entriesOf(db, congregationId, ASSIGNED)
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ action: ASSIGNED, entityType: 'Item', entityId: partId, actorId })
      expect(metadataOf(entries[0])).toEqual({
        kind: 'part',
        eventId: expect.any(Number),
        event: 'Midweek meeting',
        item: 'Talk',
        role: 'speaker',
        memberId: luc,
      })
      // Ids only: the name is read live on the page, never frozen into the entry.
      expect(String(entries[0].metadata)).not.toContain('Luc')
    })
  })

  it('writes the reader as the reader of the part', async () => {
    await withMeeting(async ({ db, congregationId, actorId, marc, partId }) => {
      await assignPart(db, partId, null, marc, null, '', congregationId, actorId)

      const entries = await entriesOf(db, congregationId, ASSIGNED)
      expect(entries).toHaveLength(1)
      expect(metadataOf(entries[0])).toMatchObject({ role: 'reader', memberId: marc })
      expect(String(entries[0].metadata)).not.toContain('Marc')
    })
  })

  it('writes an external speaker by name, with no member', async () => {
    await withMeeting(async ({ db, congregationId, actorId, speaker, partId }) => {
      await assignPart(db, partId, null, null, speaker, '', congregationId, actorId)

      const entries = await entriesOf(db, congregationId, ASSIGNED)
      expect(entries).toHaveLength(1)
      const metadata = metadataOf(entries[0])
      expect(metadata).toEqual({
        kind: 'part',
        eventId: expect.any(Number),
        event: 'Midweek meeting',
        item: 'Talk',
        role: 'speaker',
        externalSpeakerId: speaker,
      })
      expect(String(entries[0].metadata)).not.toContain('Visiting speaker')
    })
  })

  it('writes the one given away and the one given instead when a person replaces another', async () => {
    await withMeeting(async ({ db, congregationId, actorId, luc, marc, partId }) => {
      await assignPart(db, partId, luc, null, null, '', congregationId, actorId)
      await assignPart(db, partId, marc, null, null, '', congregationId, actorId)

      const removed = await entriesOf(db, congregationId, UNASSIGNED)
      const given = await entriesOf(db, congregationId, ASSIGNED)
      expect(removed.map(metadataOf)).toEqual([expect.objectContaining({ memberId: luc })])
      expect(given.map(metadataOf)).toEqual([expect.anything(), expect.objectContaining({ memberId: marc })])
    })
  })

  it('writes nothing when the same person is saved again in place', async () => {
    await withMeeting(async ({ db, congregationId, actorId, luc, partId }) => {
      await assignPart(db, partId, luc, null, null, 'Topic', congregationId, actorId)
      const before = await entriesOf(db, congregationId, ASSIGNED)
      await assignPart(db, partId, luc, null, null, 'Topic again', congregationId, actorId)

      expect(await entriesOf(db, congregationId, ASSIGNED)).toEqual(before)
      expect(await entriesOf(db, congregationId, UNASSIGNED)).toEqual([])
    })
  })

  it('writes nothing for a refused assignment', async () => {
    await withMeeting(async ({ db, congregationId, actorId, partId }) => {
      const outsider = (await db.member.create({ data: { firstname: 'Out', lastname: 'SIDER', congregationId } })).id
      const result = await assignPart(db, partId, outsider, null, null, '', congregationId, actorId)

      expect(result).toHaveProperty('error')
      expect(await entriesOf(db, congregationId, ASSIGNED)).toEqual([])
    })
  })

  it('writes one entry per person freed when the part is unassigned', async () => {
    await withMeeting(async ({ db, congregationId, actorId, luc, marc, partId }) => {
      await assignPart(db, partId, luc, marc, null, '', congregationId, actorId)
      await unassignPart(db, partId, congregationId, actorId)

      const freed = await entriesOf(db, congregationId, UNASSIGNED)
      expect(freed.map(metadataOf)).toEqual([
        expect.objectContaining({ role: 'speaker', memberId: luc }),
        expect.objectContaining({ role: 'reader', memberId: marc }),
      ])
      expect(freed[0]).toMatchObject({ entityType: 'Item', entityId: partId, actorId })
    })
  })
})

describe('a person given or taken off a duty by hand', () => {
  it('writes the person given the duty, with no part role', async () => {
    await withMeeting(async ({ db, congregationId, actorId, luc, dutyId }) => {
      await assignServicePart(db, dutyId, luc, congregationId, actorId)

      const entries = await entriesOf(db, congregationId, ASSIGNED)
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ entityType: 'Item', entityId: dutyId, actorId })
      expect(metadataOf(entries[0])).toEqual({
        kind: 'duty',
        eventId: expect.any(Number),
        event: 'Midweek meeting',
        item: 'Sound',
        memberId: luc,
      })
      expect(String(entries[0].metadata)).not.toContain('Luc')
    })
  })

  it('writes the person taken off the duty', async () => {
    await withMeeting(async ({ db, congregationId, actorId, luc, dutyId }) => {
      await assignServicePart(db, dutyId, luc, congregationId, actorId)
      await unassignServicePart(db, dutyId, congregationId, actorId)

      const entries = await entriesOf(db, congregationId, UNASSIGNED)
      expect(entries).toHaveLength(1)
      expect(metadataOf(entries[0])).toMatchObject({ kind: 'duty', memberId: luc })
    })
  })

  it('writes the group given the duty, by name', async () => {
    await withMeeting(async ({ db, congregationId, actorId, group, dutyId }) => {
      const result = await giveDuty(db, dutyId, { kind: 'group', id: group }, congregationId, actorId)
      expect(result).not.toHaveProperty('error')

      const entries = await entriesOf(db, congregationId, ASSIGNED)
      expect(entries).toHaveLength(1)
      expect(metadataOf(entries[0])).toMatchObject({ kind: 'duty', groupId: group, who: 'Group 3' })
      expect(metadataOf(entries[0])).not.toHaveProperty('memberId')
    })
  })

  it('writes the free text given the duty, as the holder', async () => {
    await withMeeting(async ({ db, congregationId, actorId, dutyId }) => {
      await giveDuty(db, dutyId, { kind: 'text', text: 'Other congregation' }, congregationId, actorId)

      const entries = await entriesOf(db, congregationId, ASSIGNED)
      expect(entries).toHaveLength(1)
      expect(metadataOf(entries[0])).toMatchObject({ kind: 'duty', who: 'Other congregation' })
    })
  })

  it('writes the holder taken off when a duty is given to nobody', async () => {
    await withMeeting(async ({ db, congregationId, actorId, group, dutyId }) => {
      await giveDuty(db, dutyId, { kind: 'group', id: group }, congregationId, actorId)
      await giveDuty(db, dutyId, { kind: 'none' }, congregationId, actorId)

      const entries = await entriesOf(db, congregationId, UNASSIGNED)
      expect(entries).toHaveLength(1)
      expect(metadataOf(entries[0])).toMatchObject({ kind: 'duty', groupId: group, who: 'Group 3' })
    })
  })
})
