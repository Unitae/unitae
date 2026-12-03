import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { heldDuties } from '~/tests/fixtures/duty-holders'

// A duty a group holds is on the home page and in the calendar of each of its members (spec D24, D61), the group read
// when they are: someone who moves to another group no longer has it. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
type Fixture = Awaited<ReturnType<typeof heldDuties>>
class Rollback extends Error {}

const { getUpcomingAssignments } = await import('./get-upcoming-assignments.server')
const { getPersonalAssignments } = await import('~/features/events/server/personal-assignments.server')

const NOW = new Date('2027-03-01T08:00:00Z')

afterAll(async () => {
  await testDb.$disconnect()
})

/** The duties of each of the fixture's people, on the home page and in the feed. */
async function dutiesOf(change: (tx: Tx, f: Fixture, congregationId: number) => Promise<unknown> = async () => {}) {
  let read: Record<string, { home: string[]; feed: string[] }> | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `group-duties-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: 'Europe/Paris' } })
        ).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const f = await heldDuties(tx, congregationId)
        await change(tx, f, congregationId)
        const db = tx as unknown as TransactionClient
        const people = {
          overseer: f.group.overseer,
          assistant: f.group.assistant,
          member: f.group.member,
          person: f.person,
        }
        read = {}
        for (const [name, { memberId, accountId }] of Object.entries(people)) {
          const home = await getUpcomingAssignments(db, memberId, congregationId, NOW)
          const feed = await getPersonalAssignments(db, accountId, congregationId, NOW)
          read[name] = {
            home: home.map(each => `${each.name}${each.group ? ` (${each.group})` : ''}`),
            feed: feed.map(each => `${each.summary} / ${each.description}`),
          }
        }
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return read
}

describe('a duty a group holds', () => {
  it('is its members’, their overseer and assistant among them, and nobody else’s', async () => {
    const duties = await dutiesOf()
    const theirs = {
      home: ['Confluence (Groupe Nord)'],
      feed: ['Service — Témoignage public · Confluence / Service — Confluence\nVotre groupe (GROUPE NORD)'],
    }
    expect(duties).toEqual({
      overseer: theirs,
      assistant: theirs,
      member: theirs,
      person: { home: ['Gare'], feed: ['Service — Témoignage public · Gare / Service — Gare'] },
    })
  })

  it('follows its members: who left the group no longer has it, who came does', async () => {
    const duties = await dutiesOf(async (tx, f) => {
      await tx.member.update({ where: { id: f.group.member.memberId }, data: { publisherGroupId: null } })
      await tx.member.update({ where: { id: f.person.memberId }, data: { publisherGroupId: f.group.id } })
    })
    expect(duties?.member?.home).toEqual([])
    expect(duties?.person?.home.sort()).toEqual(['Confluence (Groupe Nord)', 'Gare'])
  })

  // Leaving keeps the group on the record until it is anonymized, and a feed's link outlives the account.
  it('is not a member’s who left the congregation', async () => {
    const duties = await dutiesOf(async (tx, f) => {
      await tx.member.update({ where: { id: f.group.member.memberId }, data: { leftAt: NOW } })
    })
    expect(duties?.member).toEqual({ home: [], feed: [] })
  })

  it('shows once its schedule is published only', async () => {
    const duties = await dutiesOf(async (tx, f) => {
      await tx.schedule.update({ where: { id: f.scheduleId }, data: { status: 'draft' } })
      await tx.event.update({ where: { id: f.eventId }, data: { status: 'draft' } })
    })
    expect(duties?.member).toEqual({ home: [], feed: [] })
  })
})
