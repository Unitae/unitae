import { beforeEach, describe, expect, it, vi } from 'vitest'

const getEventProgramme = vi.fn()
const scheduleRightsFor = vi.fn()
vi.mock('~/features/events/server/event-programme.queries', () => ({ getEventProgramme }))
vi.mock('~/features/events/server/event-part-rooms.queries', () => ({
  listEventPartRooms: vi.fn(async () => ({ rooms: {}, joined: [] })),
}))
vi.mock('~/features/events/server/schedule-rights.server', () => ({ scheduleRightsFor }))
vi.mock('~/features/events/server/event-visibility.server', () => ({ seenBy: () => ({ AND: ['only what they see'] }) }))

const { listStudentSlips, SLIP_MEETINGS_MAX } = await import('./student-slips.server')

const slipPart = (id: number, printsStudentSlip = true) => ({
  ...{ id, name: 'Lecture', section: 'Joyaux', order: id, track: '', trackOrder: null },
  ...{ assigneeId: 9, assignee: { firstname: 'Marc', lastname: 'Dupont' }, assistant: null, externalSpeaker: null },
  preset: { key: 'bible-reading', printsStudentSlip },
})
const meeting = (id: number, parts = [slipPart(id * 10)]) => ({
  id,
  startDate: new Date(Date.UTC(2026, 10, id)),
  template: { attendanceKind: 'midweek' },
  schedules: [{ kind: 'programme', status: 'published' }],
  eventParts: parts,
})

const findMany = vi.fn()
const list = (eventIds: number[]) =>
  listStudentSlips({ event: { findMany } } as never, {
    ...{ can: () => false, userId: 1, congregationId: 10, viewer: {} as never, eventIds },
  })

beforeEach(() => {
  vi.clearAllMocks()
  findMany.mockImplementation(async ({ where }) => where.id.in.map((id: number) => ({ id, templateId: 3 })))
  scheduleRightsFor.mockImplementation(async (_db, _can, _user, events: { id: number }[]) => ({
    // Whoever reads fills every meeting but the 4th.
    rightsOf: new Map(events.map(({ id }) => [id, { canAssignParts: id !== 4 }])),
  }))
  getEventProgramme.mockImplementation(async (_db, id: number) => meeting(id))
})

describe('listStudentSlips', () => {
  it('asks for the published midweek programmes the reader sees, soonest first', async () => {
    await list([2, 3])
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { in: [2, 3] },
          congregationId: 10,
          template: { attendanceKind: 'midweek' },
          schedules: { some: { kind: 'programme', status: 'published' } },
          AND: ['only what they see'],
        },
        orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
      }),
    )
  })

  it('leaves out the meetings the reader may not fill, and those with no slip', async () => {
    getEventProgramme.mockImplementation(async (_db, id: number) => meeting(id, [slipPart(id * 10, id !== 3)]))
    const meetings = await list([2, 3, 4, 5])

    expect(meetings).not.toBe('too-many')
    expect((meetings as { slips: { id: number }[] }[]).map(({ slips }) => slips.map(({ id }) => id))).toEqual([
      [20],
      [50],
    ])
    // Its parts are not even read.
    expect(getEventProgramme).not.toHaveBeenCalledWith(expect.anything(), 4, 10)
  })

  it('refuses more meetings than one PDF takes, rather than leaving some out', async () => {
    const ids = Array.from({ length: SLIP_MEETINGS_MAX + 1 }, (_, i) => i + 5)
    await expect(list(ids)).resolves.toBe('too-many')
    expect(getEventProgramme).not.toHaveBeenCalled()
    await expect(list(ids.slice(1))).resolves.toHaveLength(SLIP_MEETINGS_MAX)
  })
})
