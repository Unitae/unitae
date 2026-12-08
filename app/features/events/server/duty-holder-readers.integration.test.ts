import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { heldDuties } from '~/tests/fixtures/duty-holders'

// A duty given to a group or a text is held: no reader counts it open, and a repetition neither takes it
// back nor withdraws its schedule for it. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { listProgrammes, scheduleSlotCounts } = await import('./programme-list.queries')
const { bulkPublishPreview } = await import('./bulk-publish-preview.queries')
const { getEventProgramme } = await import('./event-part-assignments.server')
const { giveRuleAssignees } = await import('./rule-values.server')
const { giveChangedValues } = await import('./rule-values-changes.server')
const { readRuleAssignees } = await import('~/features/events/model/rule-values')

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation<T>(
  fn: (db: TransactionClient, f: Awaited<ReturnType<typeof heldDuties>>, congregationId: number, tx: Tx) => Promise<T>,
): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `holders-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: 'Europe/Paris' } })
        ).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const f = await heldDuties(tx, congregationId)
        result = await fn(tx as unknown as TransactionClient, f, congregationId, tx)
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

/** The event's repetition naming `person` for the slots the group and the text hold, and for the open one. */
async function repetitionNaming(tx: Tx, f: Awaited<ReturnType<typeof heldDuties>>, congregationId: number) {
  const assignees = Object.fromEntries(
    [f.slots.group, f.slots.text, f.slots.open].map(slot => [slot.templateItemId, f.person.memberId]),
  )
  const rule = await tx.recurrenceRule.create({
    data: {
      ...{ eventKindId: f.kindId, weekDay: 6, startTime: '09:30', endTime: '11:00', validFrom: '2027-01-01' },
      ...{ assignees, congregationId },
    },
  })
  const { startDate, endDate } = await tx.event.update({
    where: { id: f.eventId },
    data: { recurrenceRuleId: rule.id, occurrenceDay: '2027-03-06', contentChangedAt: null },
  })
  return {
    assignees,
    event: {
      id: f.eventId,
      startDate,
      endDate,
      oldDay: '2027-01-02',
      day: '2027-01-02',
      moves: false,
      untouched: true,
    },
  }
}

const holders = async (tx: Tx, f: Awaited<ReturnType<typeof heldDuties>>) => ({
  ...(await tx.item.findUniqueOrThrow({
    where: { id: f.slots.group.id },
    select: { assigneeId: true, assigneeGroupId: true },
  })),
  text: await tx.item.findUniqueOrThrow({
    where: { id: f.slots.text.id },
    select: { assigneeId: true, assigneeText: true },
  }),
  open: (await tx.item.findUnique({ where: { id: f.slots.open.id }, select: { assigneeId: true } }))?.assigneeId,
  status: (await tx.schedule.findUniqueOrThrow({ where: { id: f.scheduleId } })).status,
})

describe('a duty held by a group or a text', () => {
  it('is filled in the list of events, in all and schedule by schedule', async () => {
    const read = await inCongregation(async (db, f, congregationId) => ({
      list: await listProgrammes(db, {
        viewer: { prepares: true },
        congregationId,
        from: new Date('2027-03-01T00:00:00Z'),
        to: new Date('2027-03-31T00:00:00Z'),
      }),
      schedules: (await scheduleSlotCounts(db, [f.eventId], congregationId)).get(f.eventId),
    }))
    expect(read.list.map(event => event.services)).toEqual([{ total: 4, filled: 3, flagged: 0 }])
    expect(read.schedules?.map(schedule => schedule.slots)).toEqual([{ total: 4, filled: 3, flagged: 0 }])
  })

  it('is no slot to fill before publishing', async () => {
    const preview = await inCongregation(async (db, f, congregationId, tx) => {
      await tx.schedule.update({ where: { id: f.scheduleId }, data: { status: 'draft' } })
      return bulkPublishPreview(db, () => true, f.person.accountId, [f.eventId], congregationId)
    })
    expect(preview.publish.map(schedule => schedule.unfilled)).toEqual([1])
  })

  it('names its holder on the event’s page, and nothing for a person’s or an open one', async () => {
    const services = await inCongregation(async (db, f, congregationId) =>
      (await getEventProgramme(db, f.eventId, congregationId))?.eventServiceParts.map(service => ({
        name: service.name,
        assignee: service.assignee?.firstname ?? null,
        ...('holder' in service && { holder: service.holder }),
      })),
    )
    expect(services).toEqual([
      { name: 'Confluence', assignee: null, holder: { kind: 'group', id: expect.any(Number), name: 'Groupe Nord' } },
      { name: 'Marché', assignee: null, holder: { kind: 'text', text: 'Assemblée de Vénissieux' } },
      { name: 'Gare', assignee: 'Nathan' },
      { name: 'Bellecour', assignee: null },
    ])
  })

  it('is not taken by the person its repetition names, who takes the open one', async () => {
    const state = await inCongregation(async (db, f, congregationId, tx) => {
      await repetitionNaming(tx, f, congregationId)
      await giveRuleAssignees(db, f.eventId, congregationId)
      return { f, ...(await holders(tx, f)) }
    })
    expect(state).toMatchObject({
      assigneeId: null,
      assigneeGroupId: state.f.group.id,
      text: { assigneeId: null, assigneeText: 'Assemblée de Vénissieux' },
      open: state.f.person.memberId,
    })
  })

  it('does not withdraw its schedule when its repetition’s people change', async () => {
    const state = await inCongregation(async (db, f, congregationId, tx) => {
      const { assignees, event } = await repetitionNaming(tx, f, congregationId)
      // Nothing left open: the two others are held, by a text and by a person.
      await tx.item.delete({ where: { id: f.slots.open.id } })
      await tx.schedule.update({ where: { id: f.scheduleId }, data: { status: 'published' } })
      await giveChangedValues(
        db,
        [event],
        {
          answers: { before: {}, after: {} },
          assignees: { before: {}, after: readRuleAssignees(assignees) },
        },
        congregationId,
      )
      return { f, ...(await holders(tx, f)) }
    })
    expect(state).toMatchObject({ assigneeId: null, assigneeGroupId: state.f.group.id, status: 'published' })
  })
})
