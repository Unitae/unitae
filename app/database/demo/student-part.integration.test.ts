import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { PartPresetKey } from '~/features/events/model/part-preset.type'
import { getPersonalAssignments } from '~/features/events/server/personal-assignments.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'
import { setItemPeople } from '~/tests/helpers/part-people'

// The demo seed's publisher login (a sister) gets a demonstration another sister held (giveStudentPart), written where the app reads it:
// on the part's room row (parallel rooms R5), kept when the seed lets the items' people go. A released midweek meeting
// in a week, written as the seed writes it, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { clearPartPeopleOnItems } = await import('~/features/events/index.server')
const { giveStudentPart } = await import('./student-part')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Read {
  /** The publisher's coming programme parts, as her calendar reads them (getPersonalAssignments). */
  before: number
  given: number
  cleared: number
  /** Whether the sister still holds the part's row afterwards. */
  sisterHolds: boolean
}

async function run(): Promise<Read> {
  let out: Read | undefined
  try {
    await testDb.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `student-part-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const sister = (
          await tx.member.create({ data: { firstname: 'Julie', lastname: 'TEST', isMale: false, congregationId } })
        ).id
        const assistant = (
          await tx.member.create({ data: { firstname: 'Anne', lastname: 'TEST', isMale: false, congregationId } })
        ).id
        const publisher = (
          await tx.member.create({ data: { firstname: 'Claire', lastname: 'TEST', isMale: false, congregationId } })
        ).id
        const account = await tx.userAccount.create({
          data: { email: `${stamp}@test.com`, password: 'x', congregationId, memberId: publisher },
        })
        const template = await tx.eventTemplate.create({
          data: { name: 'Réunion de semaine', key: `midweek-${stamp}`, congregationId },
        })
        const now = new Date()
        const startDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
        const preset = await tx.partPreset.create({
          data: { key: PartPresetKey.SchoolDemonstration, congregationId },
        })
        const written = await writeFixtureEvent(
          tx,
          congregationId,
          {
            name: 'Réunion de semaine',
            startDate,
            endDate: new Date(startDate.getTime() + 105 * 60 * 1000),
            templateId: template.id,
          },
          {
            schedules: [{ kind: 'programme', status: 'published' }],
            items: [{ name: 'Commencer une conversation', presetId: preset.id }],
          },
        )
        const [demonstration] = written.itemIds as [number]
        // As the seed's demonstrations: a student and an assistant (one without is not picked).
        await setItemPeople(tx, demonstration, { assigneeId: sister, assistantId: assistant })
        // The item carries its people too: the seed's search for a student reads the item's own slots.
        await tx.item.update({ where: { id: demonstration }, data: { assigneeId: sister, assistantId: assistant } })
        const coming = async () =>
          (await getPersonalAssignments(tx, account.id, congregationId, now)).filter(
            each => each.kind === 'programme-part',
          ).length

        const before = await coming()
        await giveStudentPart(tx, congregationId, publisher, now)
        const given = await coming()
        await clearPartPeopleOnItems(tx, congregationId)
        const cleared = await coming()
        const sisterHolds = (await tx.itemRoom.count({ where: { assigneeId: sister } })) > 0
        out = { before, given, cleared, sisterHolds }
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

describe('giveStudentPart', () => {
  it('gives the publisher the sister’s demonstration on its row, kept once the items let their people go', async () => {
    expect(await run()).toEqual({ before: 0, given: 1, cleared: 1, sisterHolds: false })
  })
})
