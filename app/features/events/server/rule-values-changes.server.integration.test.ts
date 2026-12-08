import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { combineLocalDateTime } from '~/shared/utils/event-time'

// What a change of a repetition's values does to the events that followed it: a value the event still holds of the
// old one takes the new one, an untouched event lacking one takes it, and what an event holds of its own stays.
// Under the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { giveChangedValues } = await import('./rule-values-changes.server')

const PARIS = 'Europe/Paris'
const DAY = '2026-12-09'

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `rule-changes-${process.pid}-${Date.now()}-${seq++}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: PARIS } })
        ).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        result = await fn(tx, congregationId)
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

/** A kind with a question and a duty, an event of it on the day, untouched, holding the question's old answer and the duty's. */
async function fixture(tx: Tx, congregationId: number) {
  const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `p-${seq++}`, congregationId } })
  const place = await tx.eventKindField.create({
    data: { eventKindId: kind.id, name: 'Lieu', type: 'text', order: 1, congregationId },
  })
  const template = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Conducteurs', congregationId } })
  const conductor = await tx.templateItem.create({
    data: { name: 'Conducteur', scheduleTemplateId: template.id, allowsGroup: true, congregationId },
  })
  const alain = await tx.member.create({ data: { firstname: 'A', lastname: 'DUBOIS', congregationId } })
  const leader = await tx.member.create({ data: { firstname: 'L', lastname: 'LEADER', congregationId } })
  const group = await tx.publisherGroup.create({
    data: { name: 'Groupe 3', adress: '', responsibleId: leader.id, congregationId },
  })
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
  const event = await tx.event.create({
    data: {
      name: 'Prédication',
      templateId: kind.id,
      origin: 'job',
      recurrenceRuleId: rule.id,
      occurrenceDay: DAY,
      startDate: combineLocalDateTime(DAY, '09:30', PARIS),
      endDate: combineLocalDateTime(DAY, '11:00', PARIS),
      congregationId,
    },
  })
  await tx.eventFieldValue.create({
    data: { eventId: event.id, fieldId: place.id, value: 'Salle', memberId: null, congregationId },
  })
  const schedule = await tx.schedule.create({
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
      scheduleId: schedule.id,
      templateItemId: conductor.id,
      assigneeId: alain.id,
      congregationId,
    },
  })
  return { place: place.id, conductor: conductor.id, alain: alain.id, group: group.id, event: event.id, item: item.id }
}

const untouched = (eventId: number) => ({
  id: eventId,
  startDate: combineLocalDateTime(DAY, '09:30', PARIS),
  endDate: combineLocalDateTime(DAY, '11:00', PARIS),
  oldDay: DAY,
  day: DAY,
  moves: false,
  untouched: true,
})

describe('giveChangedValues', () => {
  it('gives each event the turn of its own week after a change to a list, the event on another week taking that week', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      // The event stands for DAY, a Wednesday of the week of 2026-12-07: the list's first turn from that Monday on is 'Zoom'.
      await giveChangedValues(
        tx,
        [{ ...untouched(f.event), oldDay: DAY, day: DAY }],
        {
          answers: {
            before: { [f.place]: { value: 'Salle', memberId: null } },
            after: {
              [f.place]: {
                turns: [
                  { value: 'Zoom', memberId: null },
                  { value: 'Salle', memberId: null },
                ],
                from: '2026-12-07',
                swaps: {},
              },
            },
          },
          assignees: { before: {}, after: {} },
        },
        congregationId,
      )
      const answer = await tx.eventFieldValue.findFirstOrThrow({ where: { eventId: f.event, fieldId: f.place } })
      return answer.value
    })
    expect(outcome).toBe('Zoom')
  })

  it('moves an answer the event still holds of the old one, and keeps the one it holds of its own', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await giveChangedValues(
        tx,
        [untouched(f.event)],
        {
          answers: {
            before: { [f.place]: { value: 'Salle', memberId: null } },
            after: { [f.place]: { value: 'Zoom', memberId: null } },
          },
          assignees: { before: {}, after: {} },
        },
        congregationId,
      )
      const answer = await tx.eventFieldValue.findFirstOrThrow({ where: { eventId: f.event, fieldId: f.place } })
      return answer.value
    })
    expect(outcome).toBe('Zoom')
  })

  it('gives a duty the group the repetition names when the event holds the old holder, and keeps a holder given by hand', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const other = await tx.item.create({
        data: {
          name: 'Conducteur bis',
          eventId: f.event,
          scheduleId: (await tx.schedule.findFirstOrThrow({ where: { eventId: f.event } })).id,
          templateItemId: f.conductor,
          assigneeText: 'Autre congrégation',
          congregationId,
        },
      })
      await giveChangedValues(
        tx,
        [untouched(f.event)],
        {
          answers: { before: {}, after: {} },
          assignees: {
            before: { [f.conductor]: { kind: 'person', id: f.alain } },
            after: { [f.conductor]: { kind: 'group', id: f.group } },
          },
        },
        congregationId,
      )
      const first = await tx.item.findFirstOrThrow({ where: { id: f.item } })
      const kept = await tx.item.findFirstOrThrow({ where: { id: other.id } })
      return {
        group: first.assigneeGroupId,
        person: first.assigneeId,
        keptText: kept.assigneeText,
      }
    })
    expect(outcome.group).toBeGreaterThan(0)
    expect(outcome.person).toBeNull()
    // Its holder was given by hand (a text), not the repetition's old person: it stays.
    expect(outcome.keptText).toBe('Autre congrégation')
  })
})
