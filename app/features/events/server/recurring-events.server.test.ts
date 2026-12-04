import { beforeEach, describe, expect, it, vi } from 'vitest'

const audit = vi.fn()
// Everyone, for a kind and its repetitions: who they are for has its own tests (audience-copies.integration.test.ts).
vi.mock('~/features/events/server/event-audience.server', () => ({
  audienceOf: () => Promise.resolve({ restricted: false, groups: [], roles: [], members: [] }),
  giveAudience: () => Promise.resolve(),
}))
vi.mock('~/shared/domain/audit.server', () => ({
  AuditAction: { RecurringEventsCreated: 'event.recurring_created' },
  auditInTransaction: (_db: unknown, entry: unknown) => audit(entry),
}))
vi.mock('~/shared/infra/logger.server', () => ({ createLogger: () => ({ error: vi.fn(), info: vi.fn() }) }))

const mockDb = {
  eventTemplate: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  event: { findFirst: vi.fn(), findMany: vi.fn(), createMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  recurrenceRule: { update: vi.fn() },
  $queryRaw: vi.fn(),
}
// The kind's repetition (its own tests: recurrence-rules.server.integration.test.ts): Thursday at 19:00, in force since
// long ago, with its own mark. The kind's own weekday and hours are never read (8a-3a).
let ruleMark: string | null = null
const synced: number[] = []
// A repetition's answers and people are rule-values' integration test.
vi.mock('./rule-values.server', () => ({ giveRuleAnswers: vi.fn(), giveRuleAssignees: vi.fn() }))
vi.mock('./recurrence-rules.server', () => ({
  syncKindRule: vi.fn((_db: unknown, kind: { id: number }) => {
    synced.push(kind.id)
    return Promise.resolve({
      inForce: 1,
      total: 1,
      rules: [
        {
          id: 70 + kind.id,
          weekDay: 4,
          startTime: '19:00',
          endTime: '20:45',
          validFrom: '2026-01-01',
          validUntil: null,
          generatedUntil: ruleMark,
          name: null,
        },
      ],
    })
  }),
}))

const { extendRecurringEvents, syncRecurringKinds } = await import('./recurring-events.server')
const { reanchorEmptyMeetings } = await import('./reanchor-meetings.server')

const PARIS = 'Europe/Paris'
// Monday 16 November 2026, 02:00 in Paris.
const NOW = new Date('2026-11-16T01:00:00Z')
const thursday = { id: 6, name: 'Réunion de semaine', weekDay: 4, startTime: '19:00', endTime: '20:45' }
// The rows the job reads again after locking each template, and the mark they carry.
let rows = new Map<number, object>([[6, thursday]])
let mark: string | null = '2026-12-31'

beforeEach(() => {
  vi.resetAllMocks()
  rows = new Map<number, object>([[6, thursday]])
  mockDb.eventTemplate.findMany.mockResolvedValue([thursday])
  mockDb.eventTemplate.findFirst.mockImplementation(({ where }: { where: { id: number } }) =>
    Promise.resolve({ ...rows.get(where.id), generatedUntil: mark }),
  )
  mark = '2026-12-31'
  // Every job since PR 7 keeps the kind's mark and its only repetition's in step.
  ruleMark = '2026-12-31'
  synced.length = 0
  mockDb.event.findFirst.mockResolvedValue(null)
  mockDb.event.findMany.mockResolvedValue([])
  mockDb.event.createMany.mockResolvedValue({ count: 2 })
  mockDb.$queryRaw.mockResolvedValue([])
})

describe('extendRecurringEvents', () => {
  it('looks only at kinds holding a repetition in force today, never at the system ones nor a kind’s weekday', async () => {
    await extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })

    const [[{ where, orderBy }]] = mockDb.eventTemplate.findMany.mock.calls
    expect(where).toEqual({
      congregationId: 1,
      key: { notIn: ['freeform'] },
      OR: [{ rules: { some: { OR: [{ validUntil: null }, { validUntil: { gte: '2026-11-16' } }] } } }],
    })
    // In id order, like a kind change, so the two never wait on each other in a cycle.
    expect(orderBy).toEqual({ id: 'asc' })
  })

  it('creates bare draft events with no author at the template’s local hours, up to two months ahead', async () => {
    const created = await extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })

    const [[{ data }]] = mockDb.event.createMany.mock.calls
    expect(data).toEqual([
      {
        name: 'Réunion de semaine',
        templateId: 6,
        startDate: new Date('2027-01-07T18:00:00Z'),
        endDate: new Date('2027-01-07T19:45:00Z'),
        allDay: false,
        status: 'draft',
        createdById: null,
        origin: 'job',
        restricted: false,
        recurrenceRuleId: 76,
        occurrenceDay: '2027-01-07',
        congregationId: 1,
      },
      {
        name: 'Réunion de semaine',
        templateId: 6,
        startDate: new Date('2027-01-14T18:00:00Z'),
        endDate: new Date('2027-01-14T19:45:00Z'),
        allDay: false,
        status: 'draft',
        createdById: null,
        origin: 'job',
        restricted: false,
        recurrenceRuleId: 76,
        occurrenceDay: '2027-01-14',
        congregationId: 1,
      },
    ])
    expect(created).toBe(2)
  })

  it('locks the template before reading its mark, so an event created by hand at the same moment cannot double a day', async () => {
    const order: string[] = []
    mockDb.$queryRaw.mockImplementation(() => {
      order.push('lock')
      return Promise.resolve([])
    })
    mockDb.eventTemplate.findFirst.mockImplementation(() => {
      order.push('mark')
      return Promise.resolve({ ...thursday, generatedUntil: '2026-12-31' })
    })

    await extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })

    // Locked first (all the run's kinds at once, then this one again where it is read): never read before a lock.
    expect(order[0]).toBe('lock')
    expect(order.indexOf('mark')).toBeGreaterThan(0)
  })

  it('raises the template’s mark to the horizon', async () => {
    await extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })

    expect(mockDb.eventTemplate.update).toHaveBeenCalledWith({
      where: { id_congregationId: { id: 6, congregationId: 1 } },
      data: { generatedUntil: '2027-01-16' },
    })
  })

  it('starts after the last event on the first run', async () => {
    mark = null
    ruleMark = null
    mockDb.event.findFirst.mockResolvedValue({ startDate: new Date('2027-01-07T18:00:00Z') })

    await extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })

    const [[{ data }]] = mockDb.event.createMany.mock.calls
    expect(data.map((event: { startDate: Date }) => event.startDate)).toEqual([new Date('2027-01-14T18:00:00Z')])
  })

  it('skips a day that already has an event of the template', async () => {
    mockDb.event.findMany.mockResolvedValue([{ startDate: new Date('2027-01-07T18:00:00Z') }])

    await extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })

    const [[{ data }]] = mockDb.event.createMany.mock.calls
    expect(data).toHaveLength(1)
  })

  it('records one system entry per template that got events, and none otherwise', async () => {
    await extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'event.recurring_created',
        congregationId: 1,
        entityType: 'EventTemplate',
        entityId: 6,
        metadata: { count: 2 },
      }),
    )
    expect(audit.mock.calls[0][0].actorId).toBeUndefined()

    audit.mockClear()
    mark = '2027-01-16'
    ruleMark = '2027-01-16'
    await extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })
    expect(audit).not.toHaveBeenCalled()
    expect(mockDb.event.createMany).toHaveBeenCalledTimes(1)
  })
})

// Its repetition (plan 7d-1): kept in step with the kind first, its validity bounding the days, and its mark read and
// raised beside the kind's, which an older worker may still read (spec §7).
describe('extendRecurringEvents, from the kind’s repetition', () => {
  const run = () => extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })
  const createdDays = () =>
    (mockDb.event.createMany.mock.calls[0]?.[0].data ?? []).map(
      (event: { occurrenceDay: string }) => event.occurrenceDay,
    )

  // A kind's own weekday is never read (8a-3a): one Réglages cleared still plans the repetition it holds.
  it('keeps planning the repetition of a kind read after the lock, whatever the kind’s own weekday', async () => {
    rows = new Map<number, object>([[6, { ...thursday, weekDay: null }]])
    await run()
    expect(synced).toEqual([6])
    expect(mockDb.event.createMany).toHaveBeenCalled()
  })

  it('starts after the repetition’s own mark, and raises both to the horizon', async () => {
    // The repetition passed 7 January; the kind's mark is behind, never read.
    ruleMark = '2027-01-07'
    await run()
    expect(createdDays()).toEqual(['2027-01-14'])
    expect(mockDb.eventTemplate.update).toHaveBeenCalledWith({
      where: { id_congregationId: { id: 6, congregationId: 1 } },
      data: { generatedUntil: '2027-01-16' },
    })
    expect(mockDb.recurrenceRule.update).toHaveBeenCalledWith({
      where: { id_congregationId: { id: 76, congregationId: 1 } },
      data: { generatedUntil: '2027-01-16' },
    })
  })

  // Only a job before PR 7 raised the kind's mark alone; every one since raises both, so the kind's is never read
  // (8a-3a). A kind's mark ahead of its repetition's is not followed, and never taken back.
  it('plans from the repetition’s own mark, never the kind’s, and takes no mark back', async () => {
    mark = '2027-03-04'
    await run()
    expect(createdDays()).toEqual(['2027-01-07', '2027-01-14'])
    expect(mockDb.eventTemplate.update).not.toHaveBeenCalled()
    expect(mockDb.recurrenceRule.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { generatedUntil: '2027-01-16' } }),
    )
  })

  it('plans nothing, and moves no mark, for a kind with no repetition in force', async () => {
    const { syncKindRule } = await import('./recurrence-rules.server')
    vi.mocked(syncKindRule).mockResolvedValueOnce({ rules: [], inForce: 0, total: 0 })
    expect(await run()).toBe(0)
    expect(mockDb.event.createMany).not.toHaveBeenCalled()
    expect(mockDb.eventTemplate.update).not.toHaveBeenCalled()
    expect(mockDb.recurrenceRule.update).not.toHaveBeenCalled()
  })

  it('creates nothing before a repetition that starts later', async () => {
    const { syncKindRule } = await import('./recurrence-rules.server')
    vi.mocked(syncKindRule).mockResolvedValueOnce({
      inForce: 1,
      total: 1,
      rules: [
        {
          id: 76,
          weekDay: 4,
          startTime: '19:00',
          endTime: '20:45',
          validFrom: '2027-01-10',
          validUntil: null,
          generatedUntil: null,
          name: null,
        },
      ],
    })
    await run()
    expect(createdDays()).toEqual(['2027-01-14'])
  })

  it('creates nothing outside the repetition’s validity', async () => {
    const { syncKindRule } = await import('./recurrence-rules.server')
    vi.mocked(syncKindRule).mockResolvedValueOnce({
      inForce: 1,
      total: 1,
      rules: [
        {
          id: 76,
          weekDay: 4,
          startTime: '19:00',
          endTime: '20:45',
          validFrom: '2026-01-01',
          validUntil: '2027-01-10',
          generatedUntil: '2026-12-31',
          name: null,
        },
      ],
    })
    await run()
    expect(createdDays()).toEqual(['2027-01-07'])
  })

  it('never gives a second event to an occurrence whose event was moved on its own', async () => {
    mockDb.event.findMany.mockImplementation(({ where }: { where: { recurrenceRuleId?: number } }) =>
      // Its event sits on another day than its occurrence: both days are taken. Its own date, or it would read the clock.
      Promise.resolve(
        where.recurrenceRuleId === 76
          ? [{ occurrenceDay: '2027-01-07', startDate: new Date('2027-01-06T18:00:00Z') }]
          : [],
      ),
    )
    await run()
    expect(createdDays()).toEqual(['2027-01-14'])
  })
})

// After a restore: archives carry no repetition yet, so each recurring kind gets its own and
// its events their occurrences at once, never an event created ahead.
describe('syncRecurringKinds', () => {
  it('keeps each recurring kind’s repetition in step, the kind locked first, and creates no event', async () => {
    const order: string[] = []
    mockDb.$queryRaw.mockImplementation(() => {
      order.push('lock')
      return Promise.resolve([])
    })
    mockDb.eventTemplate.findFirst.mockImplementation(() => {
      order.push('read')
      return Promise.resolve({ ...thursday, generatedUntil: mark })
    })
    await syncRecurringKinds(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })
    expect(order).toEqual(['lock', 'read'])
    expect(synced).toEqual([6])
    expect(mockDb.event.createMany).not.toHaveBeenCalled()
    expect(mockDb.eventTemplate.update).not.toHaveBeenCalled()
  })
})

describe('extendRecurringEvents, a kind lasting whole days (D14)', () => {
  it('creates each event over the kind’s days, from its weekday, with no hours', async () => {
    const cleaning = {
      id: 8,
      name: 'Semaine de nettoyage',
      weekDay: 1,
      startTime: '19:00',
      endTime: '21:00',
      wholeDays: true,
      durationDays: 7,
    }
    rows = new Map<number, object>([[8, cleaning]])
    mockDb.eventTemplate.findMany.mockResolvedValue([cleaning])
    // Its repetition on Mondays: whole days have no hours to read.
    const { syncKindRule } = await import('./recurrence-rules.server')
    vi.mocked(syncKindRule).mockResolvedValueOnce({
      inForce: 1,
      total: 1,
      rules: [
        {
          id: 78,
          weekDay: 1,
          startTime: '19:00',
          endTime: '21:00',
          validFrom: '2026-01-01',
          validUntil: null,
          generatedUntil: '2026-12-31',
          name: null,
        },
      ],
    })

    await extendRecurringEvents(mockDb as never, { congregationId: 1, timeZone: PARIS, now: NOW })

    const [[{ data }]] = mockDb.event.createMany.mock.calls
    expect(data[0]).toMatchObject({
      startDate: new Date('2027-01-03T23:00:00Z'),
      endDate: new Date('2027-01-10T22:59:00Z'),
      allDay: true,
    })
  })
})

describe('reanchorEmptyMeetings', () => {
  // One no repetition holds keeps its own local hours: its kind's are never read (8a-3a).
  it('moves the untouched events created ahead to the same local day and their own hours in the new zone', async () => {
    // Created at 19:00 Paris on Thursday 19 November; the congregation is in fact in Réunion (UTC+4).
    mockDb.event.findMany
      .mockResolvedValueOnce([
        {
          id: 40,
          startDate: new Date('2026-11-19T18:00:00Z'),
          endDate: new Date('2026-11-19T19:45:00Z'),
          template: { wholeDays: false, durationDays: 1 },
          recurrenceRule: null,
        },
      ])
      // No other event of whole days ahead.
      .mockResolvedValueOnce([])

    await reanchorEmptyMeetings(mockDb as never, {
      congregationId: 1,
      previousTimeZone: PARIS,
      timeZone: 'Indian/Reunion',
      now: NOW,
    })

    const [[{ where }]] = mockDb.event.findMany.mock.calls
    expect(where).toMatchObject({
      congregationId: 1,
      origin: 'job',
      attendance: { is: null },
      changedOnce: false,
      contentChangedAt: null,
    })
    // The write asks again that it be untouched: one a person changed meanwhile keeps the hours they gave it.
    expect(mockDb.event.updateMany).toHaveBeenCalledWith({
      where: {
        id: 40,
        congregationId: 1,
        origin: 'job',
        attendance: { is: null },
        changedOnce: false,
        contentChangedAt: null,
      },
      data: { startDate: new Date('2026-11-19T15:00:00Z'), endDate: new Date('2026-11-19T16:45:00Z'), allDay: false },
    })
  })
})
