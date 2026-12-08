import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// What an event's repetition says of it, as the event form compares it. Under the runtime role,
// rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { repetitionOriginOf } = await import('./event-own-values.queries')

afterAll(async () => {
  await testDb.$disconnect()
})

describe('repetitionOriginOf', () => {
  it('reads the repetition’s name, its hours on the day the event stands for, its answers and people', async () => {
    let outcome: { origin: unknown; left: unknown; none: unknown; ids: { rule: number; place: number } } | undefined
    try {
      await testDb.$transaction(async (tx: Tx) => {
        const stamp = `origin-${process.pid}-${Date.now()}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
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
            assignees: { 7: 40 },
            congregationId,
          },
        })
        // Moved on its own to 14:00 the same day.
        const event = await tx.event.create({
          data: {
            name: 'Prédication à l’Annexe',
            templateId: kind.id,
            recurrenceRuleId: rule.id,
            occurrenceDay: '2026-12-09',
            startDate: new Date('2026-12-09T13:00:00Z'),
            endDate: new Date('2026-12-09T14:30:00Z'),
            congregationId,
          },
        })
        const loose = await tx.event.create({
          data: { name: 'Seul', startDate: new Date(), endDate: new Date(), congregationId },
        })
        const origin = await repetitionOriginOf(tx, event.id, congregationId, 'Europe/Paris')
        // The repetition changed from the 9th, and the event stayed as it was.
        await tx.recurrenceRule.update({ where: { id: rule.id }, data: { validUntil: '2026-12-08' } })
        outcome = {
          ids: { rule: rule.id, place: place.id },
          origin,
          left: (await repetitionOriginOf(tx, event.id, congregationId, 'Europe/Paris'))?.leftBehind,
          none: await repetitionOriginOf(tx, loose.id, congregationId, 'Europe/Paris'),
        }
        throw new Rollback()
      })
    } catch (caught) {
      if (!(caught instanceof Rollback)) throw caught
    }
    expect(outcome?.origin).toEqual({
      ruleId: outcome?.ids.rule,
      weekDay: 3,
      startTime: '09:30',
      endTime: '11:00',
      name: 'Prédication',
      format: null,
      leftBehind: false,
      startDate: new Date('2026-12-09T08:30:00Z'),
      endDate: new Date('2026-12-09T10:00:00Z'),
      answers: [{ fieldId: outcome?.ids.place, value: 'Salle du Royaume', memberId: null }],
      assignees: { 7: { kind: 'person', id: 40 } },
      audience: { restricted: false, groups: [], roles: [], members: [] },
    })
    expect(outcome?.left).toBe(true)
    expect(outcome?.none).toBeNull()
  })
})
