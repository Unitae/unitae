import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { applyStandIns } from './stand-ins'

// 20261216090000_recurrence_rules adds the repetitions' table and four columns on "Event", and moves no data (the job
// gives each kind its repetition, recurrence-rules.server.integration.test.ts). Asserted against the applied database
// (CI runs `prisma migrate deploy` first) and the shipped file: one event per occurrence, a deleted repetition leaving
// its events, its table under the tenant policy, and the file safe to run again. Against DB_URL, the schema owner,
// rolled back.
const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

const STATEMENTS = readFileSync(join(import.meta.dirname, '20261216090000_recurrence_rules', 'migration.sql'), 'utf8')
  .split('\n')
  .filter(line => !line.trimStart().startsWith('--'))
  .join('\n')
  // The policy's body holds no semicolon, so the file splits on them.
  .split(';')
  .map(statement => statement.trim())
  .filter(statement => statement.length > 0)

class Rollback extends Error {}

const UNIQUE_REFUSAL = /Unique constraint|Event_recurrenceRuleId_occurrenceDay_key/
const CHECK_NAME = /RecurrenceRule_\w+_check/
const OCCURRENCE_CHECK = /Event_occurrence_check/

afterAll(async () => {
  await testDb.$disconnect()
})

/** Runs `fn` in a congregation of its own holding a kind, rolled back; returns what it returns. */
async function inKind<T>(fn: (tx: typeof testDb, ids: { congregationId: number; kindId: number }) => Promise<T>) {
  let result: T | undefined
  try {
    await testDb.$transaction(async tx => {
      const stamp = `recurrence-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      // The kind's weekday is dropped by PR 9e-2: a stand-in, set in SQL.
      await applyStandIns(tx, 'kindRecurrence')
      const kindId = (await tx.eventTemplate.create({ data: { name: 'Type', key: stamp, congregationId } })).id
      await tx.$executeRaw`UPDATE "EventTemplate" SET "weekDay" = 4 WHERE "id" = ${kindId}`
      result = await fn(tx as unknown as typeof testDb, { congregationId, kindId })
      throw new Rollback()
    })
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

const rule = (congregationId: number, kindId: number) => ({
  eventKindId: kindId,
  weekDay: 4,
  startTime: '19:00',
  endTime: '20:45',
  validFrom: '2026-11-30',
  congregationId,
})

describe('recurrence_rules', () => {
  it('starts every event unlinked, never changed on its own, with no schedules given', async () => {
    const columns = await testDb.$queryRaw<
      { column_name: string; column_default: string | null; is_nullable: string }[]
    >`
      SELECT column_name, column_default, is_nullable FROM information_schema.columns
      WHERE table_name = 'Event' AND column_name IN ('recurrenceRuleId', 'occurrenceDay', 'changedOnce', 'schedulesGivenAt')
      ORDER BY column_name`
    expect(columns).toEqual([
      { column_name: 'changedOnce', column_default: 'false', is_nullable: 'NO' },
      { column_name: 'occurrenceDay', column_default: null, is_nullable: 'YES' },
      { column_name: 'recurrenceRuleId', column_default: null, is_nullable: 'YES' },
      { column_name: 'schedulesGivenAt', column_default: null, is_nullable: 'YES' },
    ])
  })

  it('keeps the repetitions under the tenant policy', async () => {
    const [table] = await testDb.$queryRaw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'RecurrenceRule'`
    expect(table).toEqual({ relrowsecurity: true, relforcerowsecurity: true })
    const policies = await testDb.$queryRaw<{ policyname: string }[]>`
      SELECT policyname FROM pg_policies WHERE tablename = 'RecurrenceRule'`
    expect(policies).toEqual([{ policyname: 'tenant_isolation' }])
  })

  it('holds one event per occurrence, and leaves its events when a repetition goes', async () => {
    const outcome = await inKind(async (tx, { congregationId, kindId }) => {
      const { id } = await tx.recurrenceRule.create({ data: rule(congregationId, kindId) })
      const day = new Date('2026-12-03T18:00:00Z')
      const event = (occurrenceDay: string) =>
        tx.event.create({
          data: { name: 'R', startDate: day, endDate: day, recurrenceRuleId: id, occurrenceDay, congregationId },
        })
      const { id: eventId } = await event('2026-12-03')
      let refused = ''
      try {
        // A savepoint, so the refusal does not end the transaction.
        await tx.$executeRawUnsafe('SAVEPOINT second')
        await event('2026-12-03')
      } catch (caught) {
        refused = String(caught instanceof Error ? caught.message : caught)
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT second')
      }
      await tx.recurrenceRule.delete({ where: { id } })
      const left = await tx.event.findUniqueOrThrow({
        where: { id: eventId },
        select: { recurrenceRuleId: true, occurrenceDay: true },
      })
      return { refused, left }
    })
    expect(outcome.refused).toMatch(UNIQUE_REFUSAL)
    expect(outcome.left).toEqual({ recurrenceRuleId: null, occurrenceDay: '2026-12-03' })
  })

  it('refuses a weekday out of range and an end before the start', async () => {
    const refusals = await inKind(async (tx, { congregationId, kindId }) => {
      const tries = [
        { ...rule(congregationId, kindId), weekDay: 7 },
        { ...rule(congregationId, kindId), validUntil: '2026-11-29' },
      ]
      const out: string[] = []
      for (const [index, data] of tries.entries()) {
        try {
          await tx.$executeRawUnsafe(`SAVEPOINT try${index}`)
          await tx.recurrenceRule.create({ data })
          out.push('accepted')
        } catch (caught) {
          out.push(CHECK_NAME.exec(String(caught instanceof Error ? caught.message : caught))?.[0] ?? '?')
          await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT try${index}`)
        }
      }
      return out
    })
    expect(refusals).toEqual(['RecurrenceRule_weekDay_check', 'RecurrenceRule_validity_check'])
  })

  it('refuses an event linked to a repetition without its occurrence', async () => {
    const refused = await inKind(async (tx, { congregationId, kindId }) => {
      const { id } = await tx.recurrenceRule.create({ data: rule(congregationId, kindId) })
      const day = new Date('2026-12-03T18:00:00Z')
      try {
        await tx.$executeRawUnsafe('SAVEPOINT linked')
        await tx.event.create({
          data: { name: 'R', startDate: day, endDate: day, recurrenceRuleId: id, congregationId },
        })
        return 'accepted'
      } catch (caught) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT linked')
        return OCCURRENCE_CHECK.exec(String(caught instanceof Error ? caught.message : caught))?.[0] ?? '?'
      }
    })
    expect(refused).toBe('Event_occurrence_check')
  })

  it('runs again over itself without an error', async () => {
    const ran = await inKind(async tx => {
      for (const statement of STATEMENTS) await tx.$executeRawUnsafe(statement)
      return true
    })
    expect(ran).toBe(true)
  })
})
