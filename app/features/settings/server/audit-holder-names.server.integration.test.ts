import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { anonymize } from '~/features/publishers/server/member.aggregate'
import { deleteExternalSpeaker } from '~/features/speakers/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { MemberId } from '~/shared/types/branded'

// The audit log names the people an assignment entry is about as they are now: a member or a visiting speaker is
// read by id when the page shows the entry, so a rename or an anonymisation shows on it. Rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { findAuditHolderNames } = await import('./audit-holder-names.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Fixture {
  db: TransactionClient
  congregationId: number
  actorId: number
  luc: number
  speaker: number
}

async function withFixture(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `holder-names-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      const luc = (await tx.member.create({ data: { firstname: 'Luc', lastname: 'ROUX', congregationId } })).id
      const speaker = (await tx.externalSpeaker.create({ data: { name: 'Visiting speaker', congregationId } })).id
      await fn({ db: tx as unknown as TransactionClient, congregationId, actorId, luc, speaker })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

/** An assignment entry as the page reads it: its action and metadata. */
const entry = (metadata: Record<string, unknown>) => ({
  action: 'event.assignment.assigned',
  metadata: JSON.stringify(metadata),
})

describe('findAuditHolderNames', () => {
  it('names a member and a visiting speaker by their current names, one lookup each', async () => {
    await withFixture(async ({ db, congregationId, luc, speaker }) => {
      const names = await findAuditHolderNames(
        congregationId,
        [
          entry({ kind: 'part', memberId: luc }),
          entry({ kind: 'part', externalSpeakerId: speaker }),
          entry({ kind: 'duty', groupId: 1, who: 'Group 3' }),
        ],
        db,
      )
      expect(names).toEqual(
        new Map([
          [`member:${luc}`, 'Luc ROUX'],
          [`externalSpeaker:${speaker}`, 'Visiting speaker'],
        ]),
      )
    })
  })

  it('shows a rename on every entry about the member', async () => {
    await withFixture(async ({ db, congregationId, luc }) => {
      await db.member.update({
        where: { id_congregationId: { id: luc, congregationId } },
        data: { firstname: 'Lucien' },
      })
      const names = await findAuditHolderNames(congregationId, [entry({ kind: 'part', memberId: luc })], db)
      expect(names.get(`member:${luc}`)).toBe('Lucien ROUX')
    })
  })

  it('shows the anonymised record of a member anonymised since', async () => {
    await withFixture(async ({ db, congregationId, actorId, luc }) => {
      await anonymize(db, luc as MemberId, congregationId, actorId)
      const names = await findAuditHolderNames(congregationId, [entry({ kind: 'part', memberId: luc })], db)
      expect(names.get(`member:${luc}`)).toBe('Utilisateur SUPPRIME')
    })
  })

  it('shows an empty name for a visiting speaker deleted since, as their record now holds', async () => {
    await withFixture(async ({ db, congregationId, actorId, speaker }) => {
      // A speaker is retired from the list before it is deleted.
      await db.externalSpeaker.update({
        where: { id_congregationId: { id: speaker, congregationId } },
        data: { archivedAt: new Date() },
      })
      await deleteExternalSpeaker(db, speaker, congregationId, actorId)
      const names = await findAuditHolderNames(
        congregationId,
        [entry({ kind: 'part', externalSpeakerId: speaker })],
        db,
      )
      expect(names.get(`externalSpeaker:${speaker}`)).toBe('')
    })
  })

  it('names the two groups of a change of group, within the congregation', async () => {
    await withFixture(async ({ db, congregationId, luc }) => {
      const marc = (await db.member.create({ data: { firstname: 'Marc', lastname: 'PETIT', congregationId } })).id
      const north = await db.publisherGroup.create({
        data: { name: 'North', adress: '', responsibleId: luc, congregationId },
      })
      const south = await db.publisherGroup.create({
        data: { name: 'South', adress: '', responsibleId: marc, congregationId },
      })
      const moved = {
        action: 'publisher.group.membership_changed',
        metadata: JSON.stringify({ from: north.id, to: south.id }),
      }
      expect(await findAuditHolderNames(congregationId, [moved], db)).toEqual(
        new Map([
          [`publisherGroup:${north.id}`, 'NORTH'],
          [`publisherGroup:${south.id}`, 'SOUTH'],
        ]),
      )
      expect((await findAuditHolderNames(congregationId + 999_999, [moved], db)).size).toBe(0)
    })
  })

  it('leaves out an entry naming nobody by id, and a member of another congregation', async () => {
    await withFixture(async ({ db, congregationId, luc }) => {
      const names = await findAuditHolderNames(
        congregationId + 999_999,
        [entry({ kind: 'part', memberId: luc }), { action: 'user.login', metadata: JSON.stringify({ memberId: luc }) }],
        db,
      )
      expect(names.size).toBe(0)
    })
  })
})
