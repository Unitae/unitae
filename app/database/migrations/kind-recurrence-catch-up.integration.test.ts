import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { dayOf } from '~/shared/utils/calendar-day'
import { applyStandIns } from './stand-ins'

// 20261219090000_kind_recurrence_catch_up does once what the previous image's job still did from a kind's own weekday,
// hours and mark (plan 8a-3a): a recurring kind holding no repetition gets its first, as planKindRule makes it, and a
// kind's only repetition with no mark takes the kind's. The file runs whole, twice, in a transaction rolled back, against
// DB_URL (the schema owner); CI has applied it already.
const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

const SQL = readFileSync(join(import.meta.dirname, '20261219090000_kind_recurrence_catch_up', 'migration.sql'), 'utf8')
// A zone far from UTC: a day there is not UTC's.
const ZONE = 'Pacific/Auckland'

class Rollback extends Error {}

type Tx = Pick<typeof testDb, '$executeRaw'>

/** The kind's columns PR 9e-2 drops, as the fixtures set them. */
interface KindFields {
  weekDay?: number | null
  startTime?: string
  endTime?: string
  generatedUntil?: string | null
  [column: string]: unknown
}

/** A kind's dropped columns, in SQL: an unset hour keeps its default, a null day or mark is written as null. */
async function setDroppedColumns(
  tx: Tx,
  id: number,
  values: { weekDay?: number | null; startTime?: string; endTime?: string; generatedUntil?: string | null },
) {
  await tx.$executeRaw`UPDATE "EventTemplate" SET
    "weekDay" = ${values.weekDay ?? null},
    "startTime" = COALESCE(${values.startTime ?? null}, "startTime"),
    "endTime" = COALESCE(${values.endTime ?? null}, "endTime"),
    "generatedUntil" = ${values.generatedUntil ?? null}
    WHERE "id" = ${id}`
}

interface RuleRead {
  kind: string
  weekDay: number
  startTime: string
  endTime: string
  validFrom: string
  validUntil: string | null
  generatedUntil: string | null
  restricted: boolean
  audience: { memberId: number | null }[]
}

let outcome: { rules: RuleRead[]; again: number; first: number; member: number; today: string; unknownZone: string[] }

beforeAll(async () => {
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `catch-up-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: ZONE } })
        ).id
        // The kind's weekday, hours and mark are dropped by PR 9e-2: stand-ins, written in SQL by setDroppedColumns.
        await applyStandIns(tx, 'kindRecurrence')
        const member = (await tx.member.create({ data: { firstname: 'Marie', lastname: 'M', congregationId } })).id
        const kind = async (
          key: string,
          { weekDay = null, startTime = '19:00', endTime = '20:45', generatedUntil = null, ...data }: KindFields = {},
        ) => {
          const row = await tx.eventTemplate.create({
            data: { name: key, key: `${stamp}-${key}`, congregationId, ...data },
          })
          await setDroppedColumns(tx, row.id, { weekDay, startTime, endTime, generatedUntil })
          return row.id
        }
        const rule = (eventKindId: number, data: Record<string, unknown> = {}) =>
          tx.recurrenceRule.create({
            data: {
              eventKindId,
              weekDay: 4,
              startTime: '19:00',
              endTime: '20:45',
              validFrom: '2026-01-01',
              congregationId,
              ...data,
            },
          })

        // Its first event on 2 June in Auckland (1 June in UTC), private to one person, a mark of its own.
        const past = await kind('past', { weekDay: 2, generatedUntil: '2027-01-05', restricted: true })
        await tx.eventAudience.create({ data: { eventKindId: past, memberId: member, congregationId } })
        for (const startDate of ['2026-06-01T15:00:00Z', '2027-03-02T06:00:00Z']) {
          await tx.event.create({
            data: {
              name: 'past',
              startDate: new Date(startDate),
              endDate: new Date(startDate),
              templateId: past,
              congregationId,
            },
          })
        }
        await kind('fresh', { weekDay: 6, startTime: '10:00', endTime: '11:45' })
        await kind('days', { weekDay: 1, wholeDays: true, durationDays: 7, startTime: '', endTime: '' })
        await kind('none', { weekDay: null })
        await kind('bad-day', { weekDay: 9 })
        await kind('bad-hours', { weekDay: 3, startTime: '7h', endTime: '9h' })
        const ended = await kind('ended', { weekDay: 4 })
        await rule(ended, { validUntil: '2026-06-30', generatedUntil: '2026-06-25' })
        const single = await kind('single', { weekDay: 4, generatedUntil: '2027-02-01' })
        await rule(single)
        const several = await kind('several', { weekDay: 4, generatedUntil: '2027-02-01' })
        await rule(several)
        await rule(several, { weekDay: 5 })
        await setDroppedColumns(
          tx,
          (await tx.eventTemplate.create({ data: { name: 'Autre', key: 'freeform', congregationId } })).id,
          {
            weekDay: 2,
          },
        )

        // A zone Postgres does not know, which a restored archive or a hand edit could carry: the file must still run.
        const lost = (
          await tx.congregation.create({
            data: { name: `${stamp}-lost`, slug: `${stamp}-lost`, active: true, timezone: 'Mars/Olympus' },
          })
        ).id
        const lostKind = await tx.eventTemplate.create({
          data: { name: 'lost', key: `${stamp}-lost`, congregationId: lost },
        })
        await setDroppedColumns(tx, lostKind.id, { weekDay: 3, startTime: '19:00', endTime: '20:45' })

        await tx.$executeRawUnsafe(SQL)
        const unknownZone = (
          await tx.recurrenceRule.findMany({ where: { congregationId: lost }, select: { validFrom: true } })
        ).map(rule => rule.validFrom)
        const read = () =>
          tx.recurrenceRule.findMany({
            where: { congregationId },
            orderBy: [{ eventKind: { key: 'asc' } }, { weekDay: 'asc' }],
            select: {
              eventKind: { select: { key: true } },
              weekDay: true,
              startTime: true,
              endTime: true,
              validFrom: true,
              validUntil: true,
              generatedUntil: true,
              restricted: true,
              audience: { select: { memberId: true } },
            },
          })
        const rules = (await read()).map(({ eventKind, ...row }) => ({
          kind: eventKind.key.replace(`${stamp}-`, ''),
          ...row,
        }))
        await tx.$executeRawUnsafe(SQL)
        outcome = {
          rules,
          first: rules.length,
          again: (await read()).length,
          member,
          today: dayOf(new Date(), ZONE),
          unknownZone,
        }
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
})

afterAll(async () => {
  await testDb.$disconnect()
})

describe('kind_recurrence_catch_up', () => {
  const ruleOf = (kind: string) => outcome.rules.filter(rule => rule.kind === kind)

  it('gives a recurring kind its first repetition from its first event, in its zone, with its mark and its audience', () => {
    expect(ruleOf('past')).toEqual([
      {
        kind: 'past',
        weekDay: 2,
        startTime: '19:00',
        endTime: '20:45',
        validFrom: '2026-06-02',
        validUntil: null,
        generatedUntil: '2027-01-05',
        restricted: true,
        audience: [{ memberId: outcome.member }],
      },
    ])
  })

  it('starts one with no event today, in its zone, and one of whole days without hours to read', () => {
    expect(ruleOf('fresh')).toMatchObject([
      { weekDay: 6, startTime: '10:00', validFrom: outcome.today, restricted: false },
    ])
    expect(ruleOf('days')).toMatchObject([{ weekDay: 1, validFrom: outcome.today }])
  })

  it('gives none to a kind with no weekday, one it cannot read, one holding a repetition, or the system kind', () => {
    for (const kind of ['none', 'bad-day', 'bad-hours']) expect(ruleOf(kind)).toEqual([])
    expect(ruleOf('ended')).toHaveLength(1)
    expect(outcome.rules.filter(rule => rule.kind === 'freeform')).toEqual([])
  })

  it('gives a kind’s only repetition with no mark the kind’s, and leaves one among several as it is', () => {
    expect(ruleOf('single').map(rule => rule.generatedUntil)).toEqual(['2027-02-01'])
    expect(ruleOf('several').map(rule => rule.generatedUntil)).toEqual([null, null])
    expect(ruleOf('ended').map(rule => rule.generatedUntil)).toEqual(['2026-06-25'])
  })

  // The column's own default: a congregation whose zone Postgres does not know never stops the migration.
  it('reads today in Paris for a congregation whose zone Postgres does not know', () => {
    expect(outcome.unknownZone).toEqual([dayOf(new Date(), 'Europe/Paris')])
  })

  it('changes nothing when run again', () => {
    expect(outcome.first).toBe(7)
    expect(outcome.again).toBe(outcome.first)
  })
})
