import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { combineLocalDateTime } from '~/shared/utils/event-time'

// A repetition's values reach the events it creates (spec D55, plan 7d-2d): its answers to its kind's questions, and the
// people of its kind's in-form duties, written as the system so the event stays untouched (§5.1a). A duties schedule
// every slot of which holds the repetition's person, with no conflict, starts published (D68) and tells nobody (D72);
// one with a slot left open, or a person absent that day, stays a draft. Under the runtime role, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { giveRuleAnswers, giveRuleAssignees } = await import('./rule-values.server')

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
        const stamp = `rule-values-${process.pid}-${Date.now()}-${seq++}`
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

/** A kind with two questions and an in-form duties template of two slots, a repetition, and one meeting of it. */
async function fixture(
  tx: Tx,
  congregationId: number,
  rule: { fieldValues?: object; assignees?: (slots: { first: number; second: number }) => object },
) {
  const member = async (lastname: string) =>
    (await tx.member.create({ data: { firstname: 'A', lastname, congregationId } })).id
  const alain = await member('DUBOIS')
  const eric = await member('GARCIA')
  const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `p-${seq++}`, congregationId } })
  const place = await tx.eventKindField.create({
    data: { eventKindId: kind.id, name: 'Lieu', type: 'text', order: 1, congregationId },
  })
  const host = await tx.eventKindField.create({
    data: { eventKindId: kind.id, name: 'Chez', type: 'person', order: 2, congregationId },
  })
  const template = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Conducteurs', congregationId } })
  const first = await tx.templateItem.create({
    data: { name: 'Conducteur', scheduleTemplateId: template.id, congregationId },
  })
  const second = await tx.templateItem.create({
    data: { name: 'Second conducteur', scheduleTemplateId: template.id, congregationId },
  })
  const slots = { first: first.id, second: second.id }
  const repetition = await tx.recurrenceRule.create({
    data: {
      eventKindId: kind.id,
      weekDay: 3,
      startTime: '09:30',
      endTime: '11:00',
      validFrom: '2026-11-01',
      fieldValues: (rule.fieldValues ?? {}) as never,
      assignees: (rule.assignees?.(slots) ?? {}) as never,
      congregationId,
    },
  })
  const event = await tx.event.create({
    data: {
      name: 'Prédication',
      templateId: kind.id,
      origin: 'job',
      recurrenceRuleId: repetition.id,
      occurrenceDay: DAY,
      startDate: combineLocalDateTime(DAY, '09:30', PARIS),
      endDate: combineLocalDateTime(DAY, '11:00', PARIS),
      congregationId,
    },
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
  for (const [name, templateItemId] of [
    ['Conducteur', first.id],
    ['Second conducteur', second.id],
  ] as const) {
    await tx.item.create({
      data: { name, eventId: event.id, scheduleId: schedule.id, templateItemId, congregationId },
    })
  }
  // Built as a person would, which marks the event: the job's own meeting starts unmarked.
  await tx.event.update({ where: { id: event.id }, data: { contentChangedAt: null } })
  return { alain, eric, place: place.id, host: host.id, slots, repetition: repetition.id, event: event.id, schedule }
}

const stateOf = async (tx: Tx, eventId: number) => ({
  untouched: (await tx.event.findFirstOrThrow({ where: { id: eventId } })).contentChangedAt == null,
  status: (await tx.schedule.findFirstOrThrow({ where: { eventId } })).status,
  assignees: (await tx.item.findMany({ where: { eventId }, orderBy: { id: 'asc' } })).map(item => item.assigneeId),
  notices: await tx.notificationEvent.count(),
})

describe('giveRuleAnswers', () => {
  it('writes the repetition’s answers onto its events as the system, leaving out a question the kind no longer has', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, {})
      await tx.recurrenceRule.update({
        where: { id: f.repetition },
        data: {
          fieldValues: {
            [f.place]: { value: 'Salle du Royaume', memberId: null },
            [f.host]: { value: '', memberId: f.alain },
            999999: { value: 'gone', memberId: null },
          },
        },
      })
      await giveRuleAnswers(tx, f.repetition, [f.event], congregationId)
      const values = await tx.eventFieldValue.findMany({
        where: { eventId: f.event },
        orderBy: { fieldId: 'asc' },
        select: { fieldId: true, value: true, memberId: true },
      })
      return { f, values, untouched: (await stateOf(tx, f.event)).untouched }
    })
    expect(outcome.values).toEqual([
      { fieldId: outcome.f.place, value: 'Salle du Royaume', memberId: null },
      { fieldId: outcome.f.host, value: '', memberId: outcome.f.alain },
    ])
    expect(outcome.untouched).toBe(true)
  })
})

describe('giveRuleAssignees', () => {
  it('gives each slot the repetition’s person and publishes the schedule it fills entirely, telling nobody', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, {})
      await tx.recurrenceRule.update({
        where: { id: f.repetition },
        data: { assignees: { [f.slots.first]: f.alain, [f.slots.second]: f.eric } },
      })
      await giveRuleAssignees(tx, f.event, congregationId)
      return { f, state: await stateOf(tx, f.event) }
    })
    expect(outcome.state).toEqual({
      untouched: true,
      status: 'published',
      assignees: [outcome.f.alain, outcome.f.eric],
      notices: 0,
    })
  })

  it('leaves the schedule a draft when the repetition leaves a slot open', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, {})
      await tx.recurrenceRule.update({ where: { id: f.repetition }, data: { assignees: { [f.slots.first]: f.alain } } })
      await giveRuleAssignees(tx, f.event, congregationId)
      return { f, state: await stateOf(tx, f.event) }
    })
    expect(outcome.state).toMatchObject({ status: 'draft', assignees: [outcome.f.alain, null], untouched: true })
  })

  it('names a person absent that day, and leaves the schedule a draft', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, {})
      await tx.recurrenceRule.update({
        where: { id: f.repetition },
        data: { assignees: { [f.slots.first]: f.alain, [f.slots.second]: f.eric } },
      })
      await tx.absence.create({
        data: {
          memberId: f.eric,
          startDate: combineLocalDateTime('2026-12-08', '00:00', PARIS),
          endDate: combineLocalDateTime('2026-12-10', '23:59', PARIS),
          congregationId,
        },
      })
      await giveRuleAssignees(tx, f.event, congregationId)
      return { f, state: await stateOf(tx, f.event) }
    })
    expect(outcome.state).toMatchObject({ status: 'draft', assignees: [outcome.f.alain, outcome.f.eric] })
  })
})
