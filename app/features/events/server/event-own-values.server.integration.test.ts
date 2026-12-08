import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: vi.fn(),
}))

// « revenir à … » on an event a repetition holds: one value goes back to the repetition's — its name,
// its day and hours, or an answer. The event stays changed on its own while anything else still differs. Under
// the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { revertToRepetition } = await import('./event-own-values.server')

afterAll(async () => {
  await testDb.$disconnect()
})

const PARIS = 'Europe/Paris'
let seq = 0

type Target = Parameters<typeof revertToRepetition>[2]

/** A step of the case: a target, or « the Lieu answer », whose id the fixture knows. */
type Step = Target | 'field'

async function revertAll(targets: Step[]) {
  let read:
    | {
        name: string
        startDate: Date
        endDate: Date
        format: string | null
        changedOnce: boolean
        place: string | null
      }
    | undefined
  try {
    await testDb.$transaction(async (tx: Tx) => {
      const stamp = `revert-${process.pid}-${Date.now()}-${seq++}`
      const congregationId = (
        await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: PARIS } })
      ).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.invalid`, password: 'x', congregationId } })
      ).id
      const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: stamp, congregationId } })
      const place = await tx.eventKindField.create({
        data: { eventKindId: kind.id, name: 'Lieu', type: 'text', order: 1, congregationId },
      })
      const rule = await tx.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-11-01',
          fieldValues: { [place.id]: { value: 'Salle du Royaume', memberId: null } },
          format: 'Hybrid',
          congregationId,
        },
      })
      // Changed on its own: renamed, moved to 14:00 the next day, at the Annexe, on site only.
      const event = await tx.event.create({
        data: {
          name: 'À l’Annexe',
          templateId: kind.id,
          origin: 'manual',
          recurrenceRuleId: rule.id,
          occurrenceDay: '2026-12-09',
          changedOnce: true,
          format: 'OnSite',
          startDate: new Date('2026-12-10T13:00:00Z'),
          endDate: new Date('2026-12-10T14:30:00Z'),
          congregationId,
        },
      })
      await tx.eventFieldValue.create({
        data: { eventId: event.id, fieldId: place.id, value: 'Annexe', congregationId },
      })
      for (const target of targets) {
        const resolved: Target = target === 'field' ? { fieldId: place.id } : target
        await revertToRepetition(tx, event.id, resolved, { congregationId, actorId, timeZone: PARIS })
      }
      const after = await tx.event.findFirstOrThrow({ where: { id: event.id } })
      const answer = await tx.eventFieldValue.findFirst({ where: { eventId: event.id, fieldId: place.id } })
      read = { ...after, place: answer?.value ?? null }
      throw new Rollback()
    })
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return read
}

describe('revertToRepetition', () => {
  it('puts its name back, the event still changed on its own while its day and answer differ', async () => {
    expect(await revertAll(['name'])).toMatchObject({ name: 'Prédication', changedOnce: true, place: 'Annexe' })
  })

  it('puts its day and hours back on the day it stands for', async () => {
    expect(await revertAll(['when'])).toMatchObject({
      startDate: new Date('2026-12-09T08:30:00Z'),
      endDate: new Date('2026-12-09T10:00:00Z'),
      changedOnce: true,
    })
  })

  it('puts its format back, the event still changed on its own while its name differs', async () => {
    expect(await revertAll(['format'])).toMatchObject({ format: 'Hybrid', name: 'À l’Annexe', changedOnce: true })
  })

  it('puts an answer back, and once nothing differs the event is no longer changed on its own', async () => {
    expect(await revertAll(['name', 'when', 'field', 'format'])).toMatchObject({
      place: 'Salle du Royaume',
      changedOnce: false,
    })
  })
})
