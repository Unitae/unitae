import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { combineLocalDateTime } from '~/shared/utils/event-time'

// The dialog's counts of a changed list are the write's own resolution, read only: for one fixture, the counts agree with
// what changeRepetition then does to the events. Under the runtime role, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { changeRepetition } = await import('./change-repetition.server')
const { listChangeCounts } = await import('./repetition-change-counts.queries')

const PARIS = 'Europe/Paris'
const NOW = new Date('2026-12-01T09:00:00Z')
const DAYS = ['2026-12-09', '2026-12-16', '2026-12-23']

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `change-counts-${process.pid}-${Date.now()}-${seq++}`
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

/**
 * A repetition on Wednesdays from 2026-11-01 whose place is « Salle » on each of three coming events; the first and the
 * third are untouched, the second was changed by hand to « Mien ».
 */
async function fixture(tx: Tx, congregationId: number) {
  const actorId = (
    await tx.userAccount.create({ data: { email: `actor-${seq++}@test.invalid`, password: 'x', congregationId } })
  ).id
  const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `p-${seq++}`, congregationId } })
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
      fieldValues: { [String(place.id)]: { value: 'Salle', memberId: null } } as never,
      assignees: {} as never,
      congregationId,
    },
  })
  for (const [index, day] of DAYS.entries()) {
    const event = await tx.event.create({
      data: {
        name: 'Prédication',
        templateId: kind.id,
        origin: 'job',
        recurrenceRuleId: rule.id,
        occurrenceDay: day,
        startDate: combineLocalDateTime(day, '09:30', PARIS),
        endDate: combineLocalDateTime(day, '11:00', PARIS),
        contentChangedAt: null,
        changedOnce: index === 1,
        congregationId,
      },
    })
    await tx.eventFieldValue.create({
      data: {
        eventId: event.id,
        fieldId: place.id,
        value: index === 1 ? 'Mien' : 'Salle',
        memberId: null,
        congregationId,
      },
    })
  }
  return { actorId, congregationId, rule: rule.id, place: place.id, events: await eventIdsOf(tx, rule.id) }
}

async function eventIdsOf(tx: Tx, ruleId: number) {
  const rows = await tx.event.findMany({
    where: { recurrenceRuleId: ruleId },
    orderBy: { occurrenceDay: 'asc' },
    select: { id: true },
  })
  return rows.map(row => row.id)
}

async function placesOf(tx: Tx, eventIds: number[], fieldId: number) {
  const rows = await tx.eventFieldValue.findMany({
    where: { eventId: { in: eventIds }, fieldId },
    orderBy: { eventId: 'asc' },
    select: { eventId: true, value: true },
  })
  return rows.map(row => row.value)
}

describe('listChangeCounts', () => {
  it('counts the events a changed list takes and those that keep their own value, as the write then does', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const input = {
        from: DAYS[0],
        movePrepared: false,
        fieldValues: { [f.place]: { value: 'Zoom', memberId: null } },
        assignees: {},
      }
      const counted = await listChangeCounts(tx, f.rule, input, { congregationId, timeZone: PARIS, now: NOW })
      await changeRepetition(
        tx,
        f.rule,
        {
          name: null,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          ...input,
        },
        { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW },
      )
      const after = await placesOf(tx, f.events, f.place)
      return { counted, after }
    })
    // The first and the third take the list; the second keeps its own value.
    expect(outcome.counted).toEqual({ changes: 2, keeps: 1 })
    expect(outcome.after).toEqual(['Zoom', 'Mien', 'Zoom'])
  })

  it('counts nothing when the list changes from a day already gone', async () => {
    const counted = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      return listChangeCounts(
        tx,
        f.rule,
        { from: '2026-11-25', movePrepared: false, fieldValues: {}, assignees: {} },
        { congregationId, timeZone: PARIS, now: NOW },
      )
    })
    expect(counted).toBeNull()
  })
})
