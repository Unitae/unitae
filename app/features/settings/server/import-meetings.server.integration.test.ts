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

// A restore into a congregation the recurring-events job already ran for, as on the day it signs up: the seeded kind
// has its repetition (from today, its mark two months on) and its empty meetings. The archive's kind of the same key
// meets on Tuesdays, its last meeting a fortnight ago. After the restore, the kind's repetition is the archive's
// (from its first meeting, every restored Tuesday linked), and the job's next run starts again from today, leaving no
// week empty. Under the runtime role, against the database.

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

const today = dayOf(new Date(), PARIS)
// The archive's Tuesdays: five weeks, the last a fortnight or more ago.
const lastArchived = onOrBefore(addDays(today, -14), 2)
const archived = [28, 21, 14, 7, 0].map(days => addDays(lastArchived, -days))

/**
 * An archive from before repetitions (2.33) carries the kind's own weekday and hours; 2.39 no longer writes them. Puts
 * them back on the midweek kind, as the older archive had them.
 */
async function withOlderKinds(zip: JsZip): Promise<void> {
  const lines = ((await zip.file('data/programme-templates.ndjson')?.async('string')) ?? '')
    .split('\n')
    .filter(line => line !== '')
  const out = lines.map(line => {
    const kind = JSON.parse(line) as Record<string, unknown>
    const older = kind.key === KEY ? { ...kind, weekDay: 2, startTime: '19:00', endTime: '20:45' } : kind
    return `${JSON.stringify(older)}\n`
  })
  zip.file('data/programme-templates.ndjson', out.join(''))
}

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
  rules: { validFrom: string; weekDay: number; generatedUntil: string | null }[]
  restored: { day: string; linked: boolean; occurrenceDay: string | null }[]
  created: string[]
}

beforeAll(async () => {
  sourceId = (
    await testDb.congregation.create({
      data: { name: `Restore rules src ${ts}`, slug: `restore-rules-src-${ts}`, active: true, timezone: PARIS },
    })
  ).id
  targetId = (
    await testDb.congregation.create({
      data: { name: `Restore rules dst ${ts}`, slug: `restore-rules-dst-${ts}`, active: true, timezone: PARIS },
    })
  ).id
  await withScope(sourceId, async tx => {
    const kind = await tx.eventTemplate.create({
      data: {
        name: 'Réunion de semaine',
        key: KEY,
        weekDay: 2,
        startTime: '19:00',
        endTime: '20:45',
        congregationId: sourceId,
      },
    })
    for (const day of archived) {
      // 19:00 in Paris, whatever the season.
      const offset = new Date(`${day}T12:00:00Z`).toLocaleString('en-US', {
        timeZone: PARIS,
        hour: '2-digit',
        hour12: false,
      })
      const hourUtc = 19 - (Number(offset) - 12)
      const start = new Date(`${day}T${String(hourUtc).padStart(2, '0')}:00:00Z`)
      await tx.event.create({
        data: {
          name: 'Réunion de semaine',
          startDate: start,
          endDate: new Date(start.getTime() + 105 * 60_000),
          templateId: kind.id,
          origin: 'manual',
          status: 'released',
          congregationId: sourceId,
        },
      })
    }
  })
  // The target as on its first day: the seeded kind meets on Thursdays, its seeded repetition with it (8a-3a), and the
  // job already ran.
  await withScope(targetId, async tx => {
    const seeded = await tx.eventTemplate.create({
      data: {
        name: 'Réunion de semaine',
        key: KEY,
        weekDay: 4,
        startTime: '19:00',
        endTime: '20:45',
        congregationId: targetId,
      },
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
  // An archive from before repetitions (2.33) has no such file at all: its kinds' weekday and hours say it all.
  zip.remove('data/recurrence-rules.ndjson')
  await withOlderKinds(zip)
  await withScope(targetId, tx => importMeetings(zip, tx, new EntityIdMap(), targetId, async () => undefined))
  const created = await withScope(targetId, async tx => {
    const before = new Set((await tx.event.findMany({ select: { id: true } })).map(event => event.id))
    await extendRecurringEvents(tx, { congregationId: targetId, timeZone: PARIS, now: new Date() })
    const after = await tx.event.findMany({ orderBy: { startDate: 'asc' }, select: { id: true, startDate: true } })
    return after.filter(event => !before.has(event.id)).map(event => dayOf(event.startDate, PARIS))
  })
  outcome = await withScope(targetId, async tx => {
    const rules = await tx.recurrenceRule.findMany({ select: { validFrom: true, weekDay: true, generatedUntil: true } })
    const restored = (
      await tx.event.findMany({
        where: { origin: 'manual' },
        orderBy: { startDate: 'asc' },
        select: { startDate: true, recurrenceRuleId: true, occurrenceDay: true },
      })
    ).map(event => ({
      day: dayOf(event.startDate, PARIS),
      linked: event.recurrenceRuleId != null,
      occurrenceDay: event.occurrenceDay,
    }))
    return { rules, restored, created }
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

describe('a restore into a congregation the job already ran for', () => {
  it('replaces the seeded repetition with the archive’s, from its first meeting, every restored meeting linked', () => {
    expect(outcome.rules).toHaveLength(1)
    expect(outcome.rules[0]).toMatchObject({ weekDay: 2, validFrom: archived[0] })
    expect(outcome.restored).toEqual(archived.map(day => ({ day, linked: true, occurrenceDay: day })))
  })

  it('starts the job again from today, leaving no week empty', () => {
    // Every Tuesday from today on, up to the two months ahead: the first within a week of today.
    expect(outcome.created.length).toBeGreaterThan(7)
    expect(outcome.created[0]! >= today && outcome.created[0]! <= addDays(today, 6)).toBe(true)
    for (const [index, day] of outcome.created.entries()) {
      if (index > 0) expect(day).toBe(addDays(outcome.created[index - 1]!, 7))
    }
  })
})

// The archive-wide sign (8a-3a): one carrying the repetitions file, even empty, says what its kinds repeat; their
// weekday never gives one back, as a kind whose repetitions were all removed keeps none.
describe('a restore of an archive carrying its repetitions, none for this kind', () => {
  it('gives the kind no repetition from its weekday', async () => {
    const other = (
      await testDb.congregation.create({
        data: { name: `Restore rules 2.34 ${ts}`, slug: `restore-rules-234-${ts}`, active: true, timezone: PARIS },
      })
    ).id
    try {
      const zip = await exportZip(sourceId)
      const rules = await withScope(other, async tx => {
        await importMeetings(zip, tx, new EntityIdMap(), other, async () => undefined)
        return tx.recurrenceRule.count()
      })
      expect(rules).toBe(0)
    } finally {
      await withScope(other, async tx => {
        await tx.auditLog.deleteMany({})
        await tx.event.deleteMany({})
        await tx.recurrenceRule.deleteMany({})
        await tx.eventTemplate.deleteMany({})
      })
      await testDb.congregation.deleteMany({ where: { id: other } })
    }
  })
})

// An archive older than 2.16 carries no hours for its kinds (8a-3b reads a recurrence from the archive alone): a seeded
// meeting's recurrence takes the hours the seed gives it, as the kind it was restored over used to hold, so its restored
// meetings at those hours are its occurrences.
describe('a restore of an archive older than 2.16, into a congregation as on its first day', () => {
  it('gives the seeded meeting its seeded hours, every restored meeting linked', async () => {
    const other = (
      await testDb.congregation.create({
        data: { name: `Restore rules 2.15 ${ts}`, slug: `restore-rules-215-${ts}`, active: true, timezone: PARIS },
      })
    ).id
    try {
      // As seeded since 8a-3b: no hours on the kind, its repetition holding them.
      await withScope(other, async tx => {
        const seeded = await tx.eventTemplate.create({
          data: { name: 'Réunion de semaine', key: KEY, congregationId: other },
        })
        await tx.recurrenceRule.create({
          data: {
            eventKindId: seeded.id,
            weekDay: 4,
            startTime: '19:00',
            endTime: '20:45',
            validFrom: dayOf(new Date(), PARIS),
            congregationId: other,
          },
        })
      })
      const zip = await exportZip(sourceId)
      zip.remove('data/recurrence-rules.ndjson')
      await withOlderKinds(zip)
      const kinds = (await zip.file('data/programme-templates.ndjson')?.async('string')) ?? ''
      const older = kinds
        .split('\n')
        .filter(line => line !== '')
        .map(line => {
          const { startTime: _start, endTime: _end, ...kind } = JSON.parse(line) as Record<string, unknown>
          return `${JSON.stringify(kind)}\n`
        })
      zip.file('data/programme-templates.ndjson', older.join(''))
      const read = await withScope(other, async tx => {
        await importMeetings(zip, tx, new EntityIdMap(), other, async () => undefined)
        const rules = await tx.recurrenceRule.findMany({ select: { weekDay: true, startTime: true, endTime: true } })
        const restored = await tx.event.findMany({ where: { origin: 'manual' }, select: { recurrenceRuleId: true } })
        return { rules, linked: restored.map(event => event.recurrenceRuleId != null) }
      })
      expect(read.rules).toEqual([{ weekDay: 2, startTime: '19:00', endTime: '20:45' }])
      expect(read.linked).toEqual(archived.map(() => true))
    } finally {
      await withScope(other, async tx => {
        await tx.auditLog.deleteMany({})
        await tx.event.deleteMany({})
        await tx.recurrenceRule.deleteMany({})
        await tx.eventTemplate.deleteMany({})
      })
      await testDb.congregation.deleteMany({ where: { id: other } })
    }
  })
})
