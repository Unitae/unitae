import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

// A publisher's cadence on a part and on a duty, against real rows (plan T12): the readers read items, one kind each. In
// every meeting a part is named like the duty and a duty like the part, both held by someone else: they must never show
// in the other's cadence.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { resolvePublisherCadence } = await import('./resolve-publisher-cadence.server')

const DAYS = ['2027-03-04', '2027-03-11', '2027-03-18', '2027-03-25', '2027-04-01']
const CURRENT = 3

class Rollback extends Error {}

type Entry = { assigned: boolean; personName: string | null }
interface Cadence {
  past: Entry[]
  future: Entry[]
  hasHistory: boolean
  savedMatchesSelection: boolean
}

let memo: Promise<{ part: Cadence; duty: Cadence }> | undefined

function snapshot() {
  memo ??= (async () => {
    let result: { part: Cadence; duty: Cadence } | undefined
    try {
      await testDb.$transaction(
        async tx => {
          const stamp = `cadence-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
          const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
          await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
          const db = tx as unknown as TransactionClient
          const paul = await tx.member.create({ data: { firstname: 'Paul', lastname: 'MARTIN', congregationId } })
          const luc = await tx.member.create({ data: { firstname: 'Luc', lastname: 'ROUX', congregationId } })
          const template = await tx.eventTemplate.create({
            data: { name: 'Réunion de semaine', key: `midweek-${stamp}`, congregationId },
          })
          let current: {
            event: { id: number; templateId: number | null; startDate: Date }
            part: number
            duty: number
          } = {
            event: { id: 0, templateId: template.id, startDate: new Date() },
            part: 0,
            duty: 0,
          }
          for (const [index, day] of DAYS.entries()) {
            const startDate = new Date(`${day}T18:00:00Z`)
            // Paul reads and runs the sound in the first two meetings; the third has nobody on either. In every meeting a
            // part is named like the duty and a duty like the part, held by Luc.
            const holder = index < 2 ? paul.id : null
            const written = await writeFixtureEvent(
              db,
              congregationId,
              { name: 'Réunion', startDate, endDate: new Date(`${day}T19:45:00Z`), templateId: template.id },
              {
                schedules: [
                  { kind: 'programme', status: 'published' },
                  { kind: 'duty', status: 'published' },
                ],
                items: [
                  { name: 'Lecture', assigneeId: holder },
                  { name: 'Sono', kind: 'duty', assigneeId: holder },
                  { name: 'Sono', assigneeId: luc.id },
                  { name: 'Lecture', kind: 'duty', assigneeId: luc.id },
                ],
              },
            )
            if (index === CURRENT) {
              current = {
                event: { id: written.eventId, templateId: template.id, startDate },
                part: written.itemIds[0],
                duty: written.itemIds[1],
              }
            }
          }
          // The readers and the cadence exclusions take item ids.
          const partItemId = current.part
          const dutyItemId = current.duty
          const ask = (anchor: { excludePartAssignmentId: number | null; excludeServiceAssignmentId: number | null }) =>
            resolvePublisherCadence(db, {
              viewer: { prepares: true },
              userId: paul.id,
              event: current.event,
              congregationId,
              partSlot: 'assignee',
              ...anchor,
            })
          result = {
            part: await ask({ excludePartAssignmentId: partItemId, excludeServiceAssignmentId: null }),
            duty: await ask({ excludePartAssignmentId: null, excludeServiceAssignmentId: dutyItemId }),
          }
          throw new Rollback()
        },
        { timeout: 20_000 },
      )
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    if (!result) throw new Error('the fixture never ran')
    return result
  })()
  return memo
}

afterAll(async () => {
  await testDb.$disconnect()
})

const PAST = [
  { assigned: true, personName: 'Paul MARTIN' },
  { assigned: true, personName: 'Paul MARTIN' },
  { assigned: false, personName: null },
]

describe("a publisher's cadence", () => {
  it('follows the part from meeting to meeting, never the duty named like it', async () => {
    const { part } = await snapshot()

    expect(part.past.map(({ assigned, personName }) => ({ assigned, personName }))).toEqual(PAST)
    expect(part).toMatchObject({ hasHistory: true, savedMatchesSelection: false })
    expect(part.future).toHaveLength(1)
  })

  it('follows the duty from meeting to meeting, never the part named like it', async () => {
    const { duty } = await snapshot()

    expect(duty.past.map(({ assigned, personName }) => ({ assigned, personName }))).toEqual(PAST)
    expect(duty).toMatchObject({ hasHistory: true, savedMatchesSelection: false })
    expect(duty.future).toHaveLength(1)
  })
})
