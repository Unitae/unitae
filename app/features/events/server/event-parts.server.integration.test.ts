import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: vi.fn(),
}))

// An event a repetition holds that a person renames or moves is changed on its own (D21, plan 7d-2d): a later change to
// the repetition leaves it alone. Writing what it already holds changes nothing. Under the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { updateEvent } = await import('./event-parts.server')

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function changedOnceAfter(
  change: (event: { name: string; startDate: Date; endDate: Date }) => object,
  linked = true,
) {
  let changedOnce: boolean | undefined
  try {
    await testDb.$transaction(async (tx: Tx) => {
      const stamp = `update-event-${process.pid}-${Date.now()}-${seq++}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.invalid`, password: 'x', congregationId } })
      ).id
      const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: stamp, congregationId } })
      const rule = await tx.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-11-01',
          congregationId,
        },
      })
      const fields = {
        name: 'Prédication',
        startDate: new Date('2026-12-09T08:30:00Z'),
        endDate: new Date('2026-12-09T10:00:00Z'),
      }
      const event = await tx.event.create({
        data: {
          ...fields,
          templateId: kind.id,
          origin: 'job',
          ...(linked ? { recurrenceRuleId: rule.id, occurrenceDay: '2026-12-09' } : {}),
          congregationId,
        },
      })
      await updateEvent(tx, event.id, congregationId, change(fields), actorId)
      changedOnce = (await tx.event.findFirstOrThrow({ where: { id: event.id } })).changedOnce
      throw new Rollback()
    })
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return changedOnce
}

describe('updateEvent, on an event a repetition holds', () => {
  it('marks it changed on its own when a person renames it', async () => {
    expect(await changedOnceAfter(() => ({ name: 'Prédication à l’Annexe' }))).toBe(true)
  })

  it('marks it changed on its own when a person moves it', async () => {
    expect(await changedOnceAfter(() => ({ startDate: new Date('2026-12-09T13:00:00Z') }))).toBe(true)
  })

  it('leaves it as it was when what is written is what it holds', async () => {
    expect(await changedOnceAfter(fields => fields)).toBe(false)
  })

  it('never marks an event no repetition holds', async () => {
    expect(await changedOnceAfter(() => ({ name: 'Autre' }), false)).toBe(false)
  })
})
