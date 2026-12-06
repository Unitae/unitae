import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { addDays, dayOf } from '~/shared/utils/calendar-day'
import { EntityIdMap } from './data-transfer.type'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: vi.fn(),
}))

// A restore of an archive carrying its repetitions (2.34, plan 7d-1b), into a congregation the recurring-events job
// already ran for. The archive's kind met on Tuesdays, then on Wednesdays: an ended repetition and the current one, named,
// which starts on its own day rather than on the kind's first meeting. The last coming Wednesday's meeting was moved to
// the Tuesday before: it still stands for its Wednesday. Rebuilding the repetitions from the restored meetings (as for a
// 2.33 archive) would give one repetition from the first Tuesday, leave the Tuesdays and the moved meeting unlinked, and
// let the job, which starts again after the last restored meeting, create a second meeting on that Wednesday. The
// archive's are restored as they were instead. Under the runtime role, against the database.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(
    async tx => {
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      return fn(tx)
    },
    { timeout: 30_000 },
  )
}

const { importMeetings } = await import('./import-meetings.server')
const { buildExportSteps } = await import('./export-congregation.server')
const { extendRecurringEvents } = await import('~/features/events/index.server')

const PARIS = 'Europe/Paris'
const ts = Date.now()
const KEY = 'midweek-meeting'
let sourceId: number
let targetId: number

/** The local day of `weekDay` (0 = Sunday) at or before `day`. */
function onOrBefore(day: string, weekDay: number): string {
  const back = (new Date(`${day}T12:00:00Z`).getUTCDay() - weekDay + 7) % 7
  return addDays(day, -back)
}

/** 19:00 in Paris on a local day, whatever the season. */
function sevenPm(day: string): Date {
  const noonInParis = new Date(`${day}T12:00:00Z`).toLocaleString('en-US', {
    timeZone: PARIS,
    hour: '2-digit',
    hour12: false,
  })
  const hourUtc = 19 - (Number(noonInParis) - 12)
  return new Date(`${day}T${String(hourUtc).padStart(2, '0')}:00:00Z`)
}

const today = dayOf(new Date(), PARIS)
// The Wednesday repetition began three weeks before this week's Wednesday; the Tuesday one ended the day before.
const wednesdayStart = addDays(onOrBefore(today, 3), -21)
const tuesdayEnd = addDays(wednesdayStart, -1)
const lastTuesday = onOrBefore(tuesdayEnd, 2)
const tuesdays = [28, 21, 14, 7, 0].map(days => addDays(lastTuesday, -days))
// Seven Wednesdays from its first: three past, this week's, three to come.
const wednesdays = [0, 7, 14, 21, 28, 35, 42].map(days => addDays(wednesdayStart, days))
/** The last, three weeks on, moved to the Tuesday before it. */
const moved = wednesdays[6]!
const GIVEN_AT = new Date('2026-11-02T03:00:00.000Z')

async function exportZip(congregationId: number): Promise<JsZip> {
  const zip = new JsZip()
  const dataDir = zip.folder('data')!
  await withScope(congregationId, async db => {
    for (const step of buildExportSteps(db, congregationId, { includeFiles: false, includeAuditLogs: false })) {
      const lines = await step.export()
      dataDir.file(`${step.name}.ndjson`, lines.map(line => `${JSON.stringify(line)}\n`).join(''))
    }
  })
  return zip
}

let outcome: {
  rules: { weekDay: number; name: string | null; validFrom: string; validUntil: string | null; mark: string | null }[]
  restored: { day: string; ruleWeekDay: number | null; occurrenceDay: string | null; changedOnce: boolean }[]
  givenAt: Date | null
  created: string[]
}

beforeAll(async () => {
  sourceId = (
    await testDb.congregation.create({
      data: { name: `Archived rules src ${ts}`, slug: `archived-rules-src-${ts}`, active: true, timezone: PARIS },
    })
  ).id
  targetId = (
    await testDb.congregation.create({
      data: { name: `Archived rules dst ${ts}`, slug: `archived-rules-dst-${ts}`, active: true, timezone: PARIS },
    })
  ).id
  await withScope(sourceId, async tx => {
    const kind = await tx.eventTemplate.create({
      data: { name: 'Réunion de semaine', key: KEY, congregationId: sourceId },
    })
    const rule = (data: { weekDay: number; validFrom: string; validUntil?: string; name?: string }) =>
      tx.recurrenceRule.create({
        data: { eventKindId: kind.id, startTime: '19:00', endTime: '20:45', congregationId: sourceId, ...data },
      })
    const tuesday = await rule({ weekDay: 2, validFrom: tuesdays[0]!, validUntil: tuesdayEnd })
    const wednesday = await rule({ weekDay: 3, validFrom: wednesdayStart, name: 'Réunion du mercredi' })
    const meeting = (day: string, ruleId: number, occurrenceDay: string, extra: object = {}) =>
      tx.event.create({
        data: {
          name: 'Réunion de semaine',
          startDate: sevenPm(day),
          endDate: new Date(sevenPm(day).getTime() + 105 * 60_000),
          templateId: kind.id,
          origin: 'manual',
          recurrenceRuleId: ruleId,
          occurrenceDay,
          congregationId: sourceId,
          ...extra,
        },
      })
    for (const day of tuesdays) await meeting(day, tuesday.id, day)
    for (const day of wednesdays) {
      if (day === moved) await meeting(addDays(day, -1), wednesday.id, day, { changedOnce: true })
      else if (day === wednesdays[5]) await meeting(day, wednesday.id, day, { schedulesGivenAt: GIVEN_AT })
      else await meeting(day, wednesday.id, day)
    }
  })
  // The target as on its first day: the seeded kind meets on Thursdays, its seeded repetition with it, and the job already
  // ran.
  await withScope(targetId, async tx => {
    const seeded = await tx.eventTemplate.create({
      data: { name: 'Réunion de semaine', key: KEY, congregationId: targetId },
    })
    await tx.recurrenceRule.create({
      data: {
        eventKindId: seeded.id,
        weekDay: 4,
        startTime: '19:00',
        endTime: '20:45',
        validFrom: dayOf(new Date(), PARIS),
        congregationId: targetId,
      },
    })
    await extendRecurringEvents(tx, { congregationId: targetId, timeZone: PARIS, now: new Date() })
  })

  const zip = await exportZip(sourceId)
  await withScope(targetId, tx => importMeetings(zip, tx, new EntityIdMap(), targetId, async () => undefined))
  // As the restore leaves them, before the job's next run raises the current one's mark.
  const rules = await withScope(targetId, async tx =>
    (
      await tx.recurrenceRule.findMany({
        orderBy: { validFrom: 'asc' },
        select: { weekDay: true, name: true, validFrom: true, validUntil: true, generatedUntil: true },
      })
    ).map(({ generatedUntil, ...rule }) => ({ ...rule, mark: generatedUntil })),
  )
  const created = await withScope(targetId, async tx => {
    const before = new Set((await tx.event.findMany({ select: { id: true } })).map(event => event.id))
    await extendRecurringEvents(tx, { congregationId: targetId, timeZone: PARIS, now: new Date() })
    const after = await tx.event.findMany({ orderBy: { startDate: 'asc' }, select: { id: true, startDate: true } })
    return after.filter(event => !before.has(event.id)).map(event => dayOf(event.startDate, PARIS))
  })
  outcome = await withScope(targetId, async tx => {
    const events = await tx.event.findMany({
      where: { origin: 'manual' },
      orderBy: { startDate: 'asc' },
      select: {
        startDate: true,
        occurrenceDay: true,
        changedOnce: true,
        schedulesGivenAt: true,
        recurrenceRule: { select: { weekDay: true } },
      },
    })
    return {
      rules,
      restored: events.map(event => ({
        day: dayOf(event.startDate, PARIS),
        ruleWeekDay: event.recurrenceRule?.weekDay ?? null,
        occurrenceDay: event.occurrenceDay,
        changedOnce: event.changedOnce,
      })),
      givenAt: events.find(event => event.schedulesGivenAt != null)?.schedulesGivenAt ?? null,
      created,
    }
  })
}, 60_000)

afterAll(async () => {
  for (const id of [sourceId, targetId].filter(Boolean)) {
    await withScope(id, async tx => {
      await tx.auditLog.deleteMany({})
      await tx.event.deleteMany({})
      await tx.recurrenceRule.deleteMany({})
      await tx.eventTemplate.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id } })
  }
  await testDb.$disconnect()
})

describe('a restore of an archive carrying its repetitions', () => {
  it('brings back the ended repetition and the current one as they were, the seeded one gone, without a mark', () => {
    expect(outcome.rules).toEqual([
      { weekDay: 2, name: null, validFrom: tuesdays[0], validUntil: tuesdayEnd, mark: null },
      { weekDay: 3, name: 'Réunion du mercredi', validFrom: wednesdayStart, validUntil: null, mark: null },
    ])
  })

  it('links every restored meeting to its own repetition’s occurrence, the moved one to its Wednesday', () => {
    expect(outcome.restored).toEqual([
      ...tuesdays.map(day => ({ day, ruleWeekDay: 2, occurrenceDay: day, changedOnce: false })),
      ...wednesdays.map(day =>
        day === moved
          ? { day: addDays(day, -1), ruleWeekDay: 3, occurrenceDay: day, changedOnce: true }
          : { day, ruleWeekDay: 3, occurrenceDay: day, changedOnce: false },
      ),
    ])
  })

  it('keeps when a meeting got its kind’s schedules', () => {
    expect(outcome.givenAt).toEqual(GIVEN_AT)
  })

  it('lets the job create no second meeting for an occurrence the archive holds, the moved one’s included', () => {
    expect(outcome.created).not.toContain(moved)
    for (const day of wednesdays) expect(outcome.created).not.toContain(day)
    // It still runs: Wednesdays after the moved one's, up to two months ahead.
    expect(outcome.created.length).toBeGreaterThan(0)
    expect(outcome.created.every(day => day > moved)).toBe(true)
  })
})
