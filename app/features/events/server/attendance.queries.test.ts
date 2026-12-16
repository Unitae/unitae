import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockDb = {
  event: { findMany: vi.fn(), findFirst: vi.fn() },
  attendance: { findFirst: vi.fn() },
  eventTemplate: { findFirst: vi.fn(), findMany: vi.fn() },
}

const {
  countsAnyMeeting,
  eventHasAttendance,
  listAddableKinds,
  listAttendanceServiceYears,
  listLastWeekAttendance,
  listMeetingsUnderWay,
  listServiceYearAttendance,
  nextCountedMeeting,
} = await import('./attendance.queries')

const PARIS = 'Europe/Paris'

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 40,
  name: 'Réunion du week-end',
  startDate: new Date('2026-11-15T09:00:00Z'),
  templateId: 2,
  template: { attendanceKind: 'weekend' },
  attendance: {
    inPerson: 98,
    inPersonAt: new Date('2026-11-15T09:41:00Z'),
    inPersonBy: { firstname: 'Paul', lastname: 'MARTIN' },
    inPersonById: 7,
    online: null,
    onlineAt: null,
    onlineBy: null,
    onlineById: null,
  },
  _count: { schedules: 0 },
  ...overrides,
})

beforeEach(() => {
  vi.resetAllMocks()
  mockDb.event.findMany.mockResolvedValue([row()])
})

describe('listServiceYearAttendance', () => {
  it('reads the counted events of the service year, September to August in local time', async () => {
    await listServiceYearAttendance(mockDb as never, { congregationId: 1, serviceYear: 2026, timeZone: PARIS })

    const [[{ where }]] = mockDb.event.findMany.mock.calls
    expect(where.congregationId).toBe(1)
    expect(where.template).toEqual({ attendanceKind: { not: 'none' } })
    // 1 September 2026 00:00 and 31 August 2027 23:59:59.999 in Paris (summer time, UTC+2).
    expect(where.startDate.gte.toISOString()).toBe('2026-08-31T22:00:00.000Z')
    expect(where.startDate.lte.toISOString()).toBe('2027-08-31T21:59:59.999Z')
  })

  it('gives each meeting its local day, kind and both counts with who entered them', async () => {
    const [meeting] = await listServiceYearAttendance(mockDb as never, {
      congregationId: 1,
      serviceYear: 2026,
      timeZone: PARIS,
    })

    expect(meeting).toEqual({
      eventId: 40,
      name: 'Réunion du week-end',
      startDate: new Date('2026-11-15T09:00:00Z'),
      day: '2026-11-15',
      kind: 'weekend',
      templateId: 2,
      inPerson: 98,
      inPersonAt: new Date('2026-11-15T09:41:00Z'),
      inPersonBy: 'Paul MARTIN',
      // Whose count it is: a recorder may change only their own.
      inPersonById: 7,
      online: null,
      onlineAt: null,
      onlineBy: null,
      onlineById: null,
      hasSchedules: false,
    })
  })

  // A meeting holding a schedule is removed from the attendance page only once its program is deleted.
  it('says whether the meeting holds a schedule', async () => {
    mockDb.event.findMany.mockResolvedValue([row({ _count: { schedules: 2 } })])

    const [meeting] = await listServiceYearAttendance(mockDb as never, {
      congregationId: 1,
      serviceYear: 2026,
      timeZone: PARIS,
    })

    expect(meeting?.hasSchedules).toBe(true)
  })

  it('names whoever entered a count from their record, where an account linked to one keeps its name', async () => {
    mockDb.event.findMany.mockResolvedValue([
      row({
        attendance: {
          ...row().attendance,
          inPersonBy: { firstname: null, lastname: null, member: { firstname: 'Maxime', lastname: 'MENSAH' } },
        },
      }),
    ])

    const [meeting] = await listServiceYearAttendance(mockDb as never, {
      congregationId: 1,
      serviceYear: 2026,
      timeZone: PARIS,
    })

    expect(meeting.inPersonBy).toBe('Maxime MENSAH')
  })

  it('reads a meeting nobody has counted yet as two empty counts', async () => {
    mockDb.event.findMany.mockResolvedValue([row({ attendance: null })])

    const [meeting] = await listServiceYearAttendance(mockDb as never, {
      congregationId: 1,
      serviceYear: 2026,
      timeZone: PARIS,
    })

    expect(meeting).toMatchObject({ inPerson: null, online: null, inPersonBy: null, onlineBy: null })
  })

  it('takes the local day, not the UTC one', async () => {
    // 00:30 on 1 December in Paris is still 30 November in UTC.
    mockDb.event.findMany.mockResolvedValue([row({ startDate: new Date('2026-11-30T23:30:00Z') })])

    const [meeting] = await listServiceYearAttendance(mockDb as never, {
      congregationId: 1,
      serviceYear: 2026,
      timeZone: PARIS,
    })

    expect(meeting.day).toBe('2026-12-01')
  })
})

describe('listMeetingsUnderWay', () => {
  it('reads the counted events that started today and are not over yet, whatever their programme status', async () => {
    const now = new Date('2026-11-15T09:30:00Z')

    await listMeetingsUnderWay(mockDb as never, { congregationId: 1, timeZone: PARIS, now })

    const [[{ where }]] = mockDb.event.findMany.mock.calls
    expect(where.congregationId).toBe(1)
    expect(where.template).toEqual({ attendanceKind: { not: 'none' } })
    expect(where.status).toBeUndefined()
    expect(where.startDate.gte.toISOString()).toBe('2026-11-14T23:00:00.000Z')
    expect(where.startDate.lte).toEqual(now)
  })
})

describe('eventHasAttendance', () => {
  // Deleting such a meeting only removes its programme: the dialog says so before.
  it('says whether a meeting has counts, in its congregation', async () => {
    mockDb.attendance.findFirst.mockResolvedValueOnce({ id: 3 }).mockResolvedValueOnce(null)

    expect(await eventHasAttendance(mockDb as never, 40, 1)).toBe(true)
    expect(await eventHasAttendance(mockDb as never, 41, 1)).toBe(false)
    // A row whose counts were both cleared keeps nothing: deleting then removes the meeting, as deleteEvent decides.
    expect(mockDb.attendance.findFirst.mock.calls[0]?.[0]?.where).toEqual({
      eventId: 40,
      congregationId: 1,
      OR: [{ inPerson: { not: null } }, { online: { not: null } }],
    })
  })
})

describe('nextCountedMeeting', () => {
  // « La saisie s’ouvre au début de la prochaine, jeudi 19 novembre à 19:00. »
  it('finds the first counted meeting still to start', async () => {
    const now = new Date('2026-11-16T09:00:00Z')
    mockDb.event.findFirst.mockResolvedValue({
      name: 'Réunion de semaine',
      startDate: new Date('2026-11-19T18:00:00Z'),
    })

    expect(await nextCountedMeeting(mockDb as never, { congregationId: 1, now })).toEqual({
      name: 'Réunion de semaine',
      startDate: new Date('2026-11-19T18:00:00Z'),
    })
    const [[{ where, orderBy }]] = mockDb.event.findFirst.mock.calls
    expect(where).toEqual({ congregationId: 1, template: { attendanceKind: { not: 'none' } }, startDate: { gt: now } })
    expect(orderBy).toEqual({ startDate: 'asc' })
  })
})

describe('countsAnyMeeting', () => {
  // « Aucune réunion n’est encore comptée » until one template counts its attendance.
  it('says whether any template of the congregation counts attendance', async () => {
    mockDb.eventTemplate.findFirst.mockResolvedValueOnce({ id: 3 }).mockResolvedValueOnce(null)

    expect(await countsAnyMeeting(mockDb as never, 1)).toBe(true)
    expect(await countsAnyMeeting(mockDb as never, 1)).toBe(false)
    expect(mockDb.eventTemplate.findFirst.mock.calls[0]?.[0]?.where).toEqual({
      congregationId: 1,
      attendanceKind: { not: 'none' },
    })
  })
})

describe('listLastWeekAttendance', () => {
  // Tuesday 17 November 2026 in Paris: last week ran from Monday 9 to Sunday 15.
  const now = new Date('2026-11-17T09:00:00Z')

  it('reads the counted meetings of last week, Monday to Sunday, with their total once complete', async () => {
    mockDb.event.findMany.mockResolvedValue([
      row({ id: 41, startDate: new Date('2026-11-12T18:00:00Z'), template: { attendanceKind: 'midweek' } }),
      row({ id: 42, startDate: new Date('2026-11-15T09:00:00Z'), attendance: { ...row().attendance, online: 21 } }),
    ])

    const week = await listLastWeekAttendance(mockDb as never, { congregationId: 1, timeZone: PARIS, now })

    expect(week).toEqual([
      { templateId: 2, day: '2026-11-12', total: null },
      { templateId: 2, day: '2026-11-15', total: 119 },
    ])
    const [[{ where, orderBy }]] = mockDb.event.findMany.mock.calls
    expect(where).toMatchObject({ congregationId: 1, template: { attendanceKind: { not: 'none' } } })
    expect(where.startDate.gte.toISOString()).toBe('2026-11-08T23:00:00.000Z')
    expect(where.startDate.lt.toISOString()).toBe('2026-11-15T23:00:00.000Z')
    expect(orderBy).toEqual({ startDate: 'asc' })
  })
})

describe('listAttendanceServiceYears', () => {
  // The export dialog offers every service year since the first counted meeting, the current one first.
  it('lists the service years from the first counted meeting held to the current one, newest first', async () => {
    mockDb.event.findFirst.mockResolvedValue({ startDate: new Date('2024-10-03T17:00:00Z') })
    const now = new Date('2026-11-17T09:00:00Z')

    expect(await listAttendanceServiceYears(mockDb as never, { congregationId: 1, timeZone: PARIS, now })).toEqual([
      2026, 2025, 2024,
    ])
    const [[{ where, orderBy }]] = mockDb.event.findFirst.mock.calls
    expect(where).toMatchObject({
      congregationId: 1,
      template: { attendanceKind: { not: 'none' } },
      startDate: { lte: now },
    })
    expect(orderBy).toEqual({ startDate: 'asc' })
  })

  it('offers the current year alone before any meeting is held', async () => {
    mockDb.event.findFirst.mockResolvedValue(null)
    const now = new Date('2026-08-31T22:30:00Z') // already September 1st in Paris
    expect(await listAttendanceServiceYears(mockDb as never, { congregationId: 1, timeZone: PARIS, now })).toEqual([
      2026,
    ])
  })
})

describe('listAddableKinds', () => {
  it('lists the counted types, never the freeform one, each with its repetitions', async () => {
    const rule = { id: 3, weekDay: 4, startTime: '19:00', endTime: '20:45', validFrom: '2026-09-01', validUntil: null }
    mockDb.eventTemplate.findMany.mockResolvedValue([
      { id: 1, name: 'Réunion de semaine', attendanceKind: 'midweek', wholeDays: false, rules: [rule] },
    ])

    const kinds = await listAddableKinds(mockDb as never, 1)

    const [[{ where }]] = mockDb.eventTemplate.findMany.mock.calls
    expect(where).toMatchObject({ congregationId: 1, attendanceKind: { not: 'none' }, key: { notIn: ['freeform'] } })
    expect(kinds).toEqual([
      { id: 1, name: 'Réunion de semaine', attendanceKind: 'midweek', wholeDays: false, rules: [rule] },
    ])
  })
})
