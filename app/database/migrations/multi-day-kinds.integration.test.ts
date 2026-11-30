import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// 20261214090000_multi_day_kinds adds no data, only columns and two rules, asserted against the applied database (CI
// runs `prisma migrate deploy` first): a kind lasts 1 to 31 days, several only as whole days, and a kind lasting
// several days is never counted in attendance (D23). Against DB_URL, the schema owner, rolled back.
const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

/** A constraint of the kinds' table, named in the database's refusal. */
const CONSTRAINT = /EventTemplate_\w+_check/

/**
 * The constraint that refuses a kind with these fields, null when accepted; in a congregation of its own, rolled back.
 */
async function refusedBy(fields: { wholeDays: boolean; durationDays: number; attendanceKind: string }) {
  let error: unknown = null
  try {
    await testDb.$transaction(async tx => {
      const stamp = `multi-day-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      try {
        await tx.eventTemplate.create({ data: { name: 'Type', key: stamp, congregationId, ...fields } })
      } catch (caught) {
        error = caught
      }
      throw new Rollback()
    })
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  if (error == null) return null
  return CONSTRAINT.exec(String(error instanceof Error ? error.message : error))?.[0] ?? String(error)
}

const accepts = async (fields: Parameters<typeof refusedBy>[0]) => (await refusedBy(fields)) == null

describe('multi_day_kinds', () => {
  it('defaults every kind to a moment in the day, and every event to its hours', async () => {
    const [kinds, events] = await Promise.all([
      testDb.$queryRaw<{ column_name: string; column_default: string }[]>`
        SELECT column_name, column_default FROM information_schema.columns
        WHERE table_name = 'EventTemplate' AND column_name IN ('wholeDays', 'durationDays') ORDER BY column_name`,
      testDb.$queryRaw<{ column_default: string }[]>`
        SELECT column_default FROM information_schema.columns WHERE table_name = 'Event' AND column_name = 'allDay'`,
    ])
    expect(kinds).toEqual([
      { column_name: 'durationDays', column_default: '1' },
      { column_name: 'wholeDays', column_default: 'false' },
    ])
    expect(events).toEqual([{ column_default: 'false' }])
  })

  it('accepts whole days uncounted, and one whole day counted', async () => {
    expect(await accepts({ wholeDays: true, durationDays: 7, attendanceKind: 'none' })).toBe(true)
    expect(await accepts({ wholeDays: true, durationDays: 1, attendanceKind: 'midweek' })).toBe(true)
  })

  it('refuses several days counted (D23), several days of a moment, and a length out of range', async () => {
    // Each by the constraint that says why: counted in attendance (every kind of it, « separate » too), or the length.
    for (const attendanceKind of ['midweek', 'weekend', 'separate']) {
      expect(await refusedBy({ wholeDays: true, durationDays: 2, attendanceKind })).toBe(
        'EventTemplate_attendance_one_day_check',
      )
    }
    expect(await refusedBy({ wholeDays: false, durationDays: 3, attendanceKind: 'none' })).toBe(
      'EventTemplate_durationDays_check',
    )
    expect(await refusedBy({ wholeDays: true, durationDays: 0, attendanceKind: 'none' })).toBe(
      'EventTemplate_durationDays_check',
    )
    expect(await refusedBy({ wholeDays: true, durationDays: 32, attendanceKind: 'none' })).toBe(
      'EventTemplate_durationDays_check',
    )
  })
})
