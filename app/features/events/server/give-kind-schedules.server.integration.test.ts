import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { addDays, dayOf } from '~/shared/utils/calendar-day'
import { combineLocalDateTime } from '~/shared/utils/event-time'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: vi.fn(),
}))

// The recurring-events job gives each meeting it made its kind's schedules (D65), the meetings it made before too
// (D71), as the system: they stay untouched (spec §5.1a, plan T13). Only a meeting holding no schedule, never given
// them, with no author, nothing a person changed, from today on; a kind with nothing to give leaves its meetings bare.
// Under the runtime role, against the database.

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

const { giveKindSchedules } = await import('./give-kind-schedules.server')
const { extendRecurringEvents, UNTOUCHED_EVENT } = await import('~/features/events/index.server')
const { ensureKindScheduleTemplate } = await import('./schedule-templates.server')
const { addTemplateRoom, setTemplatePartRooms } = await import('./template-rooms.server')
const { runWithLocale } = await import('~/shared/utils/locale-scope.server')

const PARIS = 'Europe/Paris'
const ts = Date.now()
const today = dayOf(new Date(), PARIS)
let congregationId: number
let accountId: number
let kindId: number
let bareKindId: number
const ids: Record<string, number> = {}

/** What each fixture event holds after the job's pass. */
let after: Record<
  string,
  { schedules: { status: string }[]; items: number; givenAt: Date | null; markedAt: Date | null; untouched: boolean }
>
let firstRun: number
let secondRun: number
/** « Event created » entries in the journal after the passes: the job's giving writes none (user, 2026-12-01). */
let creationEntries: number
/** A person's write in the same transaction, after the job's pass, still marks the event. */
let markedAfterSystemBlock: Date | null

/** Writes the kind's items, each into its first schedule template of the sort (made when missing, as the kind's writers do). */
async function seedKindItems(
  tx: Tx,
  kindId: number,
  items: { kind: ScheduleKind; name: string; key: string | null }[],
) {
  for (const [index, item] of items.entries()) {
    const scheduleTemplateId = (await ensureKindScheduleTemplate(
      tx as never,
      kindId,
      congregationId,
      item.kind,
    )) as number
    await tx.templateItem.create({
      data: { name: item.name, key: item.key, order: index + 1, scheduleTemplateId, congregationId },
    })
  }
}

beforeAll(async () => {
  congregationId = (
    await testDb.congregation.create({
      data: { name: `Give schedules ${ts}`, slug: `give-schedules-${ts}`, active: true, timezone: PARIS },
    })
  ).id
  await withScope(congregationId, async tx => {
    accountId = (
      await tx.userAccount.create({ data: { email: `give-${ts}@test.invalid`, password: 'x', congregationId } })
    ).id
    // Not recurring: the pass is the subject here, the job's creation another test's.
    kindId = (
      await tx.eventTemplate.create({ data: { name: 'Réunion de semaine', key: `midweek-${ts}`, congregationId } })
    ).id
    // The kind's items: a part in its programme schedule template, a service in its duties one (9e-1).
    await seedKindItems(tx, kindId, [
      { kind: ScheduleKind.Programme, name: 'Joyaux', key: null },
      { kind: ScheduleKind.Duty, name: 'Sono', key: 'sono' },
    ])
    bareKindId = (await tx.eventTemplate.create({ data: { name: 'Nettoyage', key: `cleaning-${ts}`, congregationId } }))
      .id
    const meeting = async (name: string, day: string, data: object = {}) =>
      (
        await tx.event.create({
          data: {
            name,
            templateId: kindId,
            origin: 'job',
            startDate: combineLocalDateTime(day, '19:00', PARIS),
            endDate: combineLocalDateTime(day, '20:45', PARIS),
            congregationId,
            ...data,
          },
        })
      ).id
    const soon = addDays(today, 7)
    ids.bare = await meeting('Créée d’avance', soon)
    ids.published = await meeting('Publiée sans planning', addDays(soon, 1))
    ids.given = await meeting('Plannings retirés', addDays(soon, 2), { schedulesGivenAt: new Date('2026-11-02') })
    ids.authored = await meeting('Avec un auteur', addDays(soon, 3), { createdById: accountId })
    ids.manual = await meeting('Faite à la main', addDays(soon, 4), { origin: 'manual' })
    ids.past = await meeting('Passée', addDays(today, -7))
    ids.answered = await meeting('Avec une réponse', addDays(soon, 5))
    const field = await tx.eventKindField.create({
      data: { eventKindId: kindId, name: 'Lieu', type: 'text', congregationId },
    })
    await tx.eventFieldValue.create({ data: { eventId: ids.answered, fieldId: field.id, value: 'B', congregationId } })
    ids.bareKind = await meeting('Nettoyage', addDays(soon, 6), { templateId: bareKindId })
    // Moved on its own (D21): still the job's empty meeting, given its schedules (D71).
    ids.changedOnce = await meeting('Déplacée seule', addDays(soon, 7), { changedOnce: true })
    ids.counted = await meeting('Comptée', addDays(soon, 8))
    await tx.attendance.create({ data: { eventId: ids.counted, inPerson: 40, congregationId } })
  })

  const ctx = { congregationId, timeZone: PARIS, today }
  ;[firstRun, markedAfterSystemBlock] = await withScope(congregationId, async tx => {
    const { given } = await giveKindSchedules(tx, ctx)
    const bareProgramme = await tx.schedule.findFirstOrThrow({
      where: { eventId: ids.bare, kind: 'programme' },
      select: { id: true },
    })
    await tx.item.create({
      data: { name: 'Ajoutée', eventId: ids.bare, scheduleId: bareProgramme.id, congregationId },
    })
    const marked = (await tx.event.findFirstOrThrow({ where: { id: ids.bare }, select: { contentChangedAt: true } }))
      .contentChangedAt
    // Rolled back: the person's write was only there to prove it marks.
    throw Object.assign(new Error('rollback'), { given, marked })
  }).catch((error: { given?: number; marked?: Date | null }) => {
    if (error.given == null) throw error
    return [error.given, error.marked ?? null] as const
  })
  firstRun = await withScope(congregationId, async tx => (await giveKindSchedules(tx, ctx)).given)
  secondRun = await withScope(congregationId, async tx => (await giveKindSchedules(tx, ctx)).given)

  after = await withScope(congregationId, async tx => {
    const untouched = new Set(
      (await tx.event.findMany({ where: { congregationId, ...UNTOUCHED_EVENT }, select: { id: true } })).map(e => e.id),
    )
    creationEntries = await tx.auditLog.count({ where: { action: 'event.created' } })
    const events = await tx.event.findMany({
      where: { id: { in: Object.values(ids) } },
      select: {
        id: true,
        schedulesGivenAt: true,
        contentChangedAt: true,
        schedules: { select: { status: true }, orderBy: { id: 'asc' } },
        _count: { select: { items: true } },
      },
    })
    const byId = new Map(events.map(event => [event.id, event]))
    return Object.fromEntries(
      Object.entries(ids).map(([name, id]) => {
        const event = byId.get(id)!
        return [
          name,
          {
            schedules: event.schedules,
            items: event._count.items,
            givenAt: event.schedulesGivenAt,
            markedAt: event.contentChangedAt,
            untouched: untouched.has(id),
          },
        ]
      }),
    )
  })
}, 60_000)

afterAll(async () => {
  if (congregationId) {
    await withScope(congregationId, async tx => {
      await tx.auditLog.deleteMany({})
      await tx.event.deleteMany({})
      await tx.templateItem.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.userAccount.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id: congregationId } })
  }
  await testDb.$disconnect()
})

describe('giveKindSchedules', () => {
  it('gives a meeting the job made, holding no schedule, its kind’s schedules, as the system', () => {
    expect(firstRun).toBe(3)
    expect(after.bare).toMatchObject({ items: 2, markedAt: null, untouched: true })
    expect(after.bare?.schedules.map(schedule => schedule.status)).toEqual(['draft', 'draft'])
    expect(after.bare?.givenAt).toBeInstanceOf(Date)
  })

  it('gives a released bare meeting its schedules as drafts: an event has no status of its own (author rule, 2026-12-06)', () => {
    expect(after.published?.schedules.map(schedule => schedule.status)).toEqual(['draft', 'draft'])
    expect(after.published).toMatchObject({ items: 2, markedAt: null })
  })

  it('never refills one whose schedules were given before, nor gives one a person made, changed or prepared', () => {
    for (const name of ['given', 'authored', 'manual', 'answered', 'counted'] as const) {
      expect(after[name], name).toMatchObject({ schedules: [], items: 0 })
    }
    expect(after.given?.givenAt).toEqual(new Date('2026-11-02'))
  })

  it('leaves past meetings, and a kind with nothing to give, as they are, never recorded as given', () => {
    expect(after.past).toMatchObject({ schedules: [], items: 0, givenAt: null })
    expect(after.bareKind).toMatchObject({ schedules: [], items: 0, givenAt: null })
  })

  it('gives one changed on its own too, as the system: it stays the job’s, unmarked', () => {
    expect(after.changedOnce).toMatchObject({ items: 2, markedAt: null, untouched: false })
    expect(after.changedOnce?.givenAt).toBeInstanceOf(Date)
  })

  it('writes no « event created » entry in the journal for the meetings it gives', () => {
    expect(creationEntries).toBe(0)
  })

  it('gives each meeting once', () => {
    expect(secondRun).toBe(0)
  })

  it('lets a person’s write after it, in the same transaction, mark the meeting', () => {
    expect(markedAfterSystemBlock).toBeInstanceOf(Date)
  })
})

describe('the recurring-events job', () => {
  it('gives the meetings it creates their kind’s schedules, and those a stopped kind still holds', async () => {
    const outcome = await withScope(congregationId, async tx => {
      // Its repetition on Thursdays, as seeding gives it (8a-3a): the job reads repetitions, never a kind's weekday.
      await tx.recurrenceRule.create({
        data: {
          eventKindId: kindId,
          weekDay: 4,
          startTime: '19:00',
          endTime: '20:45',
          validFrom: today,
          congregationId,
        },
      })
      // A kind with no repetition, holding a meeting the job made before: not one the job extends.
      const stoppedKind = (
        await tx.eventTemplate.create({
          data: { name: 'Ancienne réunion', key: `stopped-${ts}`, congregationId },
        })
      ).id
      await seedKindItems(tx, stoppedKind, [{ kind: ScheduleKind.Programme, name: 'Discours', key: null }])
      const day = addDays(today, 12)
      const stoppedMeeting = (
        await tx.event.create({
          data: {
            name: 'Ancienne réunion',
            templateId: stoppedKind,
            origin: 'job',
            startDate: combineLocalDateTime(day, '19:00', PARIS),
            endDate: combineLocalDateTime(day, '20:45', PARIS),
            congregationId,
          },
        })
      ).id
      const before = new Set((await tx.event.findMany({ select: { id: true } })).map(event => event.id))
      const lastEntry = (await tx.auditLog.aggregate({ _max: { id: true } }))._max.id ?? 0
      await extendRecurringEvents(tx, { congregationId, timeZone: PARIS, now: new Date() })
      const created = await tx.event.findMany({
        where: { templateId: kindId, id: { notIn: [...before] } },
        select: { schedulesGivenAt: true, contentChangedAt: true, _count: { select: { items: true } } },
      })
      const stopped = await tx.event.findFirstOrThrow({
        where: { id: stoppedMeeting },
        select: { contentChangedAt: true, _count: { select: { items: true } } },
      })
      // What this run wrote in the journal, whatever ran before it.
      const journal = await tx.auditLog.findMany({
        where: { id: { gt: lastEntry }, action: { in: ['event.created', 'event.recurring_created'] } },
        select: { action: true, entityId: true },
      })
      return { created, stopped, journal }
    })
    expect(outcome.created.length).toBeGreaterThan(0)
    for (const event of outcome.created) {
      expect(event).toMatchObject({ contentChangedAt: null, _count: { items: 2 } })
      expect(event.schedulesGivenAt).toBeInstanceOf(Date)
    }
    expect(outcome.stopped).toEqual({ contentChangedAt: null, _count: { items: 1 } })
    // The journal says the job created meetings (« N réunions créées »), never that it gave schedules.
    expect(outcome.journal).toEqual([{ action: 'event.recurring_created', entityId: kindId }])
  })
})

describe('a kind whose second room reads like its unnamed main room', () => {
  // Added from the English interface, where the main room reads « Main room »: the job, writing in the congregation's
  // French, reads both as « Salle principale ». Its meetings are still given their schedules, every night after too.
  it('still has its meetings given their schedules', async () => {
    const outcome = await withScope(congregationId, async tx => {
      const roomsKind = (
        await tx.eventTemplate.create({ data: { name: 'Assemblée', key: `rooms-${ts}`, congregationId } })
      ).id
      await seedKindItems(tx, roomsKind, [{ kind: ScheduleKind.Programme, name: 'Lecture', key: null }])
      const programme = await tx.templateItem.findFirstOrThrow({
        where: { scheduleTemplate: { eventKinds: { some: { eventKindId: roomsKind } } } },
        select: { id: true, scheduleTemplateId: true },
      })
      if (programme.scheduleTemplateId == null) throw new Error('a programme template')
      const scheduleTemplateId = programme.scheduleTemplateId
      const added = await runWithLocale('en', () =>
        addTemplateRoom(tx, scheduleTemplateId, 'Salle principale', congregationId, accountId),
      )
      if (added.outcome !== 'added') throw new Error(`room not added: ${added.outcome}`)
      const saved = await setTemplatePartRooms(tx, scheduleTemplateId, programme.id, [added.id], congregationId)
      if (saved !== 'saved') throw new Error(`part not held in both rooms: ${saved}`)
      const day = addDays(today, 15)
      const meetingId = (
        await tx.event.create({
          data: {
            name: 'Assemblée',
            templateId: roomsKind,
            origin: 'job',
            startDate: combineLocalDateTime(day, '10:00', PARIS),
            endDate: combineLocalDateTime(day, '12:00', PARIS),
            congregationId,
          },
        })
      ).id
      // The job writing in French, the congregation's language.
      const { given } = await runWithLocale('fr', () =>
        giveKindSchedules(tx, { congregationId, timeZone: PARIS, today }),
      )
      const meeting = await tx.event.findFirstOrThrow({
        where: { id: meetingId },
        select: { contentChangedAt: true, _count: { select: { items: true } } },
      })
      const rooms = await tx.itemRoom.findMany({
        where: { item: { eventId: meetingId } },
        select: { room: { select: { name: true } } },
      })
      return { given, meeting, rooms }
    })
    expect(outcome.given).toBeGreaterThanOrEqual(1)
    expect(outcome.meeting).toEqual({ contentChangedAt: null, _count: { items: 1 } })
    // Both rooms read alike: the part is held once, there.
    expect(outcome.rooms).toEqual([{ room: { name: 'Salle principale' } }])
  })
})
