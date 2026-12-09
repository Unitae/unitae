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

/** A step of the case: a target, or « the Lieu answer » or « the conductor », whose ids the fixture knows. */
type Step = Target | 'field' | 'duty'

async function revertAll(targets: Step[]) {
  let read:
    | {
        name: string
        startDate: Date
        endDate: Date
        changedOnce: boolean
        place: string | null
        format: string | null
        conductor: number | null
        assignments: { action: string; actorId: number | null; metadata: string | null }[]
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
      const template = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Conducteurs', congregationId } })
      await tx.eventKindScheduleTemplate.create({
        data: { eventKindId: kind.id, scheduleTemplateId: template.id, order: 0, inForm: true, congregationId },
      })
      const conductor = await tx.templateItem.create({
        data: { name: 'Conducteur', scheduleTemplateId: template.id, congregationId },
      })
      const alain = await tx.member.create({ data: { firstname: 'A', lastname: 'DUBOIS', congregationId } })
      const rule = await tx.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-11-01',
          fieldValues: { [place.id]: { value: 'Salle du Royaume', memberId: null } },
          format: 'OnSite',
          assignees: { [conductor.id]: alain.id },
          congregationId,
        },
      })
      // Changed on its own: renamed, moved to 14:00 the next day, at the Annexe, remote, its conductor left open.
      const event = await tx.event.create({
        data: {
          name: 'À l’Annexe',
          templateId: kind.id,
          origin: 'manual',
          recurrenceRuleId: rule.id,
          occurrenceDay: '2026-12-09',
          changedOnce: true,
          startDate: new Date('2026-12-10T13:00:00Z'),
          endDate: new Date('2026-12-10T14:30:00Z'),
          format: 'Remote',
          congregationId,
        },
      })
      await tx.eventFieldValue.create({
        data: { eventId: event.id, fieldId: place.id, value: 'Annexe', congregationId },
      })
      const service = await tx.schedule.create({
        data: {
          eventId: event.id,
          kind: 'duty',
          name: 'Conducteurs',
          status: 'draft',
          scheduleTemplateId: template.id,
          congregationId,
        },
      })
      const item = await tx.item.create({
        data: {
          name: 'Conducteur',
          eventId: event.id,
          scheduleId: service.id,
          templateItemId: conductor.id,
          congregationId,
        },
      })
      for (const target of targets) {
        const resolved: Target =
          target === 'field' ? { fieldId: place.id } : target === 'duty' ? { dutyId: conductor.id } : target
        await revertToRepetition(tx, event.id, resolved, { congregationId, actorId, timeZone: PARIS })
      }
      const after = await tx.event.findFirstOrThrow({ where: { id: event.id } })
      const answer = await tx.eventFieldValue.findFirst({ where: { eventId: event.id, fieldId: place.id } })
      const held = await tx.item.findFirstOrThrow({ where: { id: item.id } })
      const assignments = await tx.auditLog.findMany({
        where: { congregationId, action: { startsWith: 'event.assignment.' } },
        orderBy: { id: 'asc' },
        select: { action: true, actorId: true, metadata: true },
      })
      read = { ...after, place: answer?.value ?? null, conductor: held.assigneeId, assignments }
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

  it('puts an answer back, and once nothing differs the event is no longer changed on its own', async () => {
    expect(await revertAll(['name', 'when', 'field', 'format', 'duty'])).toMatchObject({
      place: 'Salle du Royaume',
      changedOnce: false,
    })
  })

  it('puts its format back, the event still changed on its own while another value differs', async () => {
    expect(await revertAll(['format'])).toMatchObject({ format: 'OnSite', changedOnce: true })
  })

  it('puts its duty’s holder back as the repetition holds it, a holder the event lacks included', async () => {
    expect(await revertAll(['duty'])).toMatchObject({ conductor: expect.any(Number), changedOnce: true })
  })

  it('writes who was given the duty back, by the person who reverted it', async () => {
    const read = await revertAll(['duty'])
    expect(read?.assignments).toHaveLength(1)
    expect(read?.assignments[0]).toMatchObject({ action: 'event.assignment.assigned', actorId: expect.any(Number) })
    expect(JSON.parse(String(read?.assignments[0].metadata))).toEqual({
      kind: 'duty',
      eventId: expect.any(Number),
      event: 'À l’Annexe',
      item: 'Conducteur',
      memberId: expect.any(Number),
    })
  })

  it('writes no assignment entry when the revert changes no holder', async () => {
    expect((await revertAll(['name']))?.assignments).toEqual([])
  })
})
