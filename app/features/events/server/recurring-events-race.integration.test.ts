import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { addDays, dayOf, startOfDay } from '~/shared/utils/calendar-day'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: vi.fn(),
}))

// Nothing keys an event on (template, day): only the template's row lock keeps the recurring-events job and an event
// created by hand at its kind's hours from both taking a day. This runs the two at the same moment, in two real
// transactions, under the runtime role.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 4,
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
    // Held open on purpose by the race cases: their own wait, not the 5 s default, says when one went wrong.
    { timeout: 30_000 },
  )
}

const { extendRecurringEvents } = await import('./recurring-events.server')
const { giveKindSchedules } = await import('./give-kind-schedules.server')
const { createProgrammeOnDay, ProgrammeExistsError } = await import('./programme-creation.server')

const PARIS = 'Europe/Paris'
const ts = Date.now()
let congregationId: number
let actorId: number

beforeAll(async () => {
  congregationId = (
    await testDb.congregation.create({ data: { name: `Race ${ts}`, slug: `race-${ts}`, active: true } })
  ).id
  await withScope(congregationId, async tx => {
    actorId = (
      await tx.userAccount.create({ data: { email: `race-${ts}@unitae.test`, password: 'x', congregationId } })
    ).id
  })
})

afterAll(async () => {
  if (congregationId) {
    await withScope(congregationId, async tx => {
      await tx.auditLog.deleteMany({})
      await tx.event.deleteMany({})
      await tx.recurrenceRule.deleteMany({})
      await tx.eventKindScheduleTemplate.deleteMany({})
      await tx.templateItem.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.userAccount.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id: congregationId } })
  }
  await testDb.$disconnect()
})

/** A kind's repetition, as seeding or « Nouvelle récurrence » gives it: the job reads repetitions only (8a-3a). */
function repetition(tx: Tx, eventKindId: number, weekDay: number) {
  return tx.recurrenceRule.create({
    data: { eventKindId, weekDay, startTime: '19:00', endTime: '20:45', validFrom: '2026-01-01', congregationId },
  })
}

/**
 * A kind with a programme template of one part, as « Modèles de planning » holds them: the job gives each meeting one
 * schedule of it and that part as an item (the template's items, not the kind's old parts).
 */
async function kindWithProgramme(tx: Tx, name: string, key: string): Promise<number> {
  const id = (await tx.eventTemplate.create({ data: { name, key, congregationId } })).id
  const programme = await tx.scheduleTemplate.create({ data: { kind: 'programme', name: 'Programme', congregationId } })
  await tx.eventKindScheduleTemplate.create({
    data: { eventKindId: id, scheduleTemplateId: programme.id, order: 0, inForm: true, congregationId },
  })
  await tx.templateItem.create({
    data: { name: 'Discours', order: 1, scheduleTemplateId: programme.id, congregationId },
  })
  return id
}

describe('the recurring-events job and a person creating an event, at the same moment', () => {
  it('never creates a day twice', async () => {
    const today = dayOf(new Date(), PARIS)
    for (let round = 0; round < 3; round++) {
      // A new template each round, with no events and no mark, as on the day a congregation begins; the job finds the
      // earlier rounds' templates already extended.
      const weekDay = round + 1
      const templateId = await withScope(congregationId, async tx => {
        const template = await tx.eventTemplate.create({
          data: { name: 'Réunion de semaine', key: `midweek-${ts}-${round}`, congregationId },
        })
        await repetition(tx, template.id, weekDay)
        return template.id
      })
      // Its next day, which the job is creating too.
      const day = [1, 2, 3, 4, 5, 6, 7]
        .map(offset => addDays(today, offset))
        .find(each => new Date(`${each}T12:00:00Z`).getUTCDay() === weekDay) as string
      await Promise.all([
        withScope(congregationId, tx =>
          extendRecurringEvents(tx, { congregationId, timeZone: PARIS, now: new Date() }),
        ),
        // Created, or refused because the job made it first: either way, one event that day.
        withScope(congregationId, tx =>
          createProgrammeOnDay(tx, { templateId, day }, { congregationId, timezone: PARIS, actorId }),
        ).catch(error => {
          if (!(error instanceof ProgrammeExistsError)) throw error
        }),
      ])

      const events = await withScope(congregationId, tx =>
        tx.event.findMany({ where: { templateId }, select: { startDate: true } }),
      )
      const days = events.map(event => dayOf(event.startDate, PARIS))
      expect(days).toContain(day)
      expect(days.length).toBeGreaterThan(4)
      expect(new Set(days).size).toBe(days.length)
    }
  })
})

// The previous image's job of PR 7's rollout (spec §7) read only the kind's weekday and mark. Every job since raises a
// repetition's mark with its kind's, and the job no longer reads the kind's (8a-3a): the races between the two are past.

describe('the job giving its meetings their kind’s schedules, beside other writers', () => {
  function kindWithPart(name: string, weekDay: number | null) {
    return withScope(congregationId, async tx => {
      const id = await kindWithProgramme(tx, name, `${name}-${ts}`)
      if (weekDay != null) await repetition(tx, id, weekDay)
      return id
    })
  }
  /** A meeting the job made before, bare: waiting for its kind's schedules. */
  function bareJobMeeting(templateId: number, day: string) {
    const start = startOfDay(day, PARIS)
    return withScope(
      congregationId,
      async tx =>
        (
          await tx.event.create({
            data: {
              name: 'Réunion',
              templateId,
              origin: 'job',
              startDate: new Date(start.getTime() + 19 * 3_600_000),
              endDate: new Date(start.getTime() + 20 * 3_600_000),
              congregationId,
            },
          })
        ).id,
    )
  }
  const held = (templateId: number) =>
    withScope(congregationId, tx =>
      tx.event.findMany({
        where: { templateId },
        select: {
          id: true,
          contentChangedAt: true,
          schedulesGivenAt: true,
          _count: { select: { items: true, schedules: true } },
        },
      }),
    )
  const job = (now = new Date()) =>
    withScope(congregationId, tx => extendRecurringEvents(tx, { congregationId, timeZone: PARIS, now }))

  // Meetings an older job made bare, waiting for their kind's schedules.
  it('gives what an older job made on its next run, each meeting once, untouched', async () => {
    const templateId = await kindWithPart('given-after-previous', 2)
    const now = new Date()
    const today = dayOf(now, PARIS)
    for (const offset of [1, 2, 3, 4, 5, 6, 7]) {
      const day = addDays(today, offset)
      if (new Date(`${day}T12:00:00Z`).getUTCDay() === 2) await bareJobMeeting(templateId, day)
    }
    await job(now)

    const events = await held(templateId)
    expect(events.length).toBeGreaterThan(7)
    for (const event of events) {
      expect(event).toMatchObject({ contentChangedAt: null, _count: { items: 1, schedules: 1 } })
      expect(event.schedulesGivenAt).toBeInstanceOf(Date)
    }
  })

  it('gives a stopped kind’s waiting meetings once when two givings meet', async () => {
    const today = dayOf(new Date(), PARIS)
    const templateId = await kindWithPart('given-twice-at-once', null)
    for (const offset of [10, 11, 12]) await bareJobMeeting(templateId, addDays(today, offset))
    const ctx = { congregationId, timeZone: PARIS, today }
    // A person editing the three meetings holds them while both givings start: they meet for certain.
    const meetings = (await held(templateId)).map(event => event.id)
    let holding = (_pid: number) => undefined as void
    const holderReady = new Promise<number>(resolve => {
      holding = resolve
    })
    let release = () => undefined as void
    const released = new Promise<void>(resolve => {
      release = resolve
    })
    const person = withScope(congregationId, async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ANY(${meetings}) ORDER BY "id" FOR UPDATE`
      holding(await backendOf(tx))
      await released
    })
    const holder = await holderReady
    const givings = Promise.all([
      withScope(congregationId, async tx => (await giveKindSchedules(tx, ctx)).given),
      withScope(congregationId, async tx => (await giveKindSchedules(tx, ctx)).given),
    ])
    try {
      // One waits on the person's meetings, the other behind it: both started before either could finish.
      await untilWaiting({ blockedBy: holder })
      await untilWaiting({ count: 2 })
    } finally {
      release()
    }
    await person
    const counts = await givings

    expect(counts[0] + counts[1]).toBe(3)
    const events = await held(templateId)
    expect(events.map(event => event._count)).toEqual([
      { items: 1, schedules: 1 },
      { items: 1, schedules: 1 },
      { items: 1, schedules: 1 },
    ])
  })

  it('leaves a meeting to a person who gives it a schedule while the job runs: it waits, reads it again', async () => {
    const day = addDays(dayOf(new Date(), PARIS), 9)
    // Off the kind's weekday: the job's occurrence linking never touches it, so only the giving meets the person.
    const weekDay = (new Date(`${day}T12:00:00Z`).getUTCDay() + 3) % 7
    const templateId = await kindWithPart('given-beside-person', weekDay)
    const meetingId = await bareJobMeeting(templateId, day)
    let added = (_pid: number) => undefined as void
    const personAdded = new Promise<number>(resolve => {
      added = resolve
    })
    let release = () => undefined as void
    const personHolds = new Promise<void>(resolve => {
      release = resolve
    })
    // The person's transaction adds a duties schedule, then waits before committing.
    const person = withScope(congregationId, async tx => {
      await tx.schedule.create({ data: { eventId: meetingId, kind: 'duty', key: 'duties', congregationId } })
      added(await backendOf(tx))
      await personHolds
    })
    const personPid = await personAdded
    const running = job()
    try {
      // The job reached the meeting and waits for the person: seen, not slept on.
      await untilWaiting({ blockedBy: personPid })
    } finally {
      release()
    }
    await Promise.all([person, running])

    const events = await held(templateId)
    const meeting = events.find(event => event.id === meetingId)
    // Read again once the person committed, and left: only the person's schedule, no part given.
    expect(meeting?._count).toEqual({ items: 0, schedules: 1 })
    expect(meeting?.schedulesGivenAt).toBeNull()
    // The run did reach this kind: the meetings it made hold their part.
    const others = events.filter(event => event.id !== meetingId)
    expect(others.length).toBeGreaterThan(0)
    for (const other of others) expect(other._count).toEqual({ items: 1, schedules: 1 })
  })
})

/** The backend of the transaction `tx` runs in: whom a writer under test waits on. */
async function backendOf(tx: Tx): Promise<number> {
  const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
  return pid
}

/**
 * Resolves once `count` transactions wait on a lock — when `blockedBy` is given, on that backend's own: the writer under
 * test is held where the test says, by whom it says, and no other session's wait can stand in for it.
 */
async function untilWaiting({ blockedBy, count = 1 }: { blockedBy?: number; count?: number } = {}): Promise<void> {
  const until = Date.now() + 10_000
  while (Date.now() < until) {
    const [{ waiting }] = await testDb.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND (${blockedBy ?? null}::int IS NULL OR ${blockedBy ?? null}::int = ANY(pg_blocking_pids(pid)))`
    if (waiting >= count) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`fewer than ${count} transactions ever waited on a lock${blockedBy ? ` held by ${blockedBy}` : ''}`)
}

// A kind change locks its two kinds in id order (event-kind-change). The job takes every kind
// it writes events of in that order too, the kinds whose meetings wait for their schedules with those it extends: a
// stopped kind of a lower id is never taken after a recurring one, which would wait on each other in a cycle.
describe('the job and a kind change, at the same moment', () => {
  it('never wait on each other in a cycle', async () => {
    const [stoppedKind, recurringKind] = await withScope(congregationId, async tx => {
      // The lower id first: the stopped kind, with a meeting the job made before, waiting for its schedules.
      const stopped = await kindWithProgramme(tx, 'stopped-kind', `stopped-kind-${ts}`)
      const recurring = await kindWithProgramme(tx, 'recurring-kind', `recurring-kind-${ts}`)
      await repetition(tx, recurring, 4)
      const day = addDays(dayOf(new Date(), PARIS), 10)
      const start = startOfDay(day, PARIS)
      await tx.event.create({
        data: {
          name: 'Réunion',
          templateId: stopped,
          origin: 'job',
          startDate: new Date(start.getTime() + 19 * 3_600_000),
          endDate: new Date(start.getTime() + 20 * 3_600_000),
          congregationId,
        },
      })
      return [stopped, recurring] as const
    })

    let stoppedHeld = () => undefined as void
    const held = new Promise<void>(resolve => {
      stoppedHeld = resolve
    })
    const kindChange = withScope(congregationId, async tx => {
      await tx.$queryRaw`SELECT "id" FROM "EventTemplate" WHERE "id" = ${stoppedKind} FOR UPDATE`
      const self = await backendOf(tx)
      stoppedHeld()
      await untilWaiting({ blockedBy: self })
      await tx.$queryRaw`SELECT "id" FROM "EventTemplate" WHERE "id" = ${recurringKind} FOR UPDATE`
    })
    await held
    const job = withScope(congregationId, tx =>
      extendRecurringEvents(tx, { congregationId, timeZone: PARIS, now: new Date() }),
    )
    const outcomes = await Promise.allSettled([kindChange, job])

    expect(outcomes.map(outcome => (outcome.status === 'rejected' ? String(outcome.reason) : 'done'))).toEqual([
      'done',
      'done',
    ])
    const given = await withScope(congregationId, tx =>
      tx.event.findMany({ where: { templateId: stoppedKind }, select: { _count: { select: { items: true } } } }),
    )
    expect(given).toEqual([{ _count: { items: 1 } }])
  })
})
