import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { slipRoomIndex } from '~/features/events/model/student-slip'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// The slips of real meetings: a student part held in two rooms, on a meeting of copies (an item per room) and on one item
// with a row per room. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('~/features/events/index.server')
const { listStudentSlips } = await import('./student-slips.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

/** Both meetings' slips, asked latest first: [student, room box] by meeting; Paul in the main room unless `mainOpen`. */
async function readSlips({ mainOpen = false, may = true, publish = true } = {}) {
  let read: unknown
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `slips-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        const account = { email: `${stamp}@test.com`, password: 'x', congregationId }
        const userId = (await tx.userAccount.create({ data: account })).id
        await seedDefaultTemplates(db, congregationId, 'fr')
        const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
        const person = async (firstname: string) =>
          (await tx.member.create({ data: { firstname, lastname: 'TEST', congregationId } })).id
        const paul = await person('Paul')
        const jean = await person('Jean')
        const seeded = await seedMeetingsInRooms(
          db,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [mainOpen ? null : paul, jean] },
          { congregationId, actorId: userId },
        )
        const eventIds = [seeded.rows, seeded.copies]
        // The fixture's part, made a student's.
        const preset = await tx.partPreset.findFirstOrThrow({ where: { printsStudentSlip: true } })
        await tx.item.updateMany({
          where: { eventId: { in: eventIds }, name: seeded.partName, schedule: { kind: 'programme' } },
          data: { section: 'Joyaux', presetId: preset.id },
        })
        if (publish) {
          await tx.schedule.updateMany({
            where: { eventId: { in: eventIds }, kind: 'programme' },
            data: { status: 'published' },
          })
        }
        const reader = { can: () => may, userId, congregationId, viewer: { prepares: true } as const }
        const meetings = await listStudentSlips(db, { ...reader, eventIds })
        if (meetings === 'too-many') throw new Error('two meetings are not too many')
        read = meetings.map(({ startDate, slips }) => [
          startDate.toISOString().slice(0, 10),
          slips.map(slip => [slip.assignee?.firstname, slipRoomIndex(slip)]),
        ])
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return read
}

describe('listStudentSlips, on real meetings', () => {
  it('prints each room’s student in both shapes of a meeting, soonest first', async () => {
    const both = [
      ['Paul', 0],
      ['Jean', 1],
    ]
    expect(await readSlips()).toEqual([
      ['2099-03-04', both],
      ['2099-03-11', both],
    ])
  })

  it('prints the second room’s student when the main room is open', async () => {
    expect(await readSlips({ mainOpen: true })).toEqual([
      ['2099-03-04', [['Jean', 1]]],
      ['2099-03-11', [['Jean', 1]]],
    ])
  })

  it('prints nothing of a draft, nor for a reader who may not fill the parts', async () => {
    expect(await readSlips({ publish: false })).toEqual([])
    expect(await readSlips({ may: false })).toEqual([])
  })
})
