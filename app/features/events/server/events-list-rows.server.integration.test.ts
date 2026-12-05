import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'

// The one path the events list and the calendar read (plan 8b): the events touching the days asked that the reader may
// see, each with only the schedules they see, a draft event only for who may act on it. In a congregation of its own,
// rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { eventsListRows } = await import('./events-list-rows.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

const FROM = new Date('2027-03-01T00:00:00Z')
const TO = new Date('2027-03-14T23:59:59Z')
const NOW = new Date('2027-02-28T12:00:00Z')

async function readRows(readers: Record<string, { can: Permission[]; prepares: boolean }>) {
  const read: Record<string, unknown> = {}
  try {
    await testDb.$transaction(async tx => {
      const stamp = `list-rows-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const event = (name: string, day: string, status: string, restricted = false) =>
        tx.event
          .create({
            data: {
              name,
              startDate: new Date(`${day}T18:00:00Z`),
              endDate: new Date(`${day}T19:45:00Z`),
              status,
              restricted,
              congregationId,
            },
          })
          .then(row => row.id)
      const meeting = await event('Réunion', '2027-03-04', 'released')
      for (const [order, kind, status, name] of [
        [0, 'programme', 'published', 'Programme'],
        [1, 'duty', 'draft', 'Services'],
      ] as const) {
        await tx.schedule.create({ data: { eventId: meeting, kind, order, status, name, congregationId } })
      }
      await event('Coordination', '2027-03-05', 'draft')
      await event('Hors période', '2027-03-20', 'released')
      // Private, with no audience row a reader could match.
      await event('Réservé', '2027-03-06', 'released', true)

      for (const [who, reader] of Object.entries(readers)) {
        const { rows, actsOnSchedules } = await eventsListRows(tx as unknown as TransactionClient, {
          can: permission => reader.can.includes(permission),
          userId: -1,
          congregationId,
          viewer: reader.prepares ? { prepares: true } : { prepares: false, memberId: null, groupIds: [], roleIds: [] },
          from: FROM,
          to: TO,
          now: NOW,
        })
        read[who] = {
          actsOnSchedules,
          rows: rows.map(row => ({
            name: row.name,
            chips: row.schedules.map(chip => [chip.name, chip.published]),
            unpublished: row.unpublished,
            canAddSchedule: row.canAddSchedule,
          })),
        }
      }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return read
}

it('shows a reader without rights the events for everyone, with their published schedules only', async () => {
  const read = await readRows({ reader: { can: [Permission.CanViewPrograms], prepares: false } })
  expect(read.reader).toEqual({
    actsOnSchedules: false,
    rows: [{ name: 'Réunion', chips: [['Programme', true]], unpublished: false, canAddSchedule: false }],
  })
})

it('shows who prepares the programmes every event, drafts included, and a bare draft to give schedules to', async () => {
  const read = await readRows({
    preparer: {
      can: [Permission.CanViewPrograms, Permission.CanManagePrograms, Permission.CanPublishPrograms],
      prepares: true,
    },
  })
  expect(read.preparer).toEqual({
    actsOnSchedules: true,
    rows: [
      {
        name: 'Réunion',
        chips: [
          ['Programme', true],
          ['Services', false],
        ],
        unpublished: false,
        canAddSchedule: false,
      },
      { name: 'Coordination', chips: [], unpublished: true, canAddSchedule: true },
      { name: 'Réservé', chips: [], unpublished: false, canAddSchedule: true },
    ],
  })
})
