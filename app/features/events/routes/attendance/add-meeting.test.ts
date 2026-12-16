import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

const permissionsContext = Symbol('permissions')
const currentAccountContext = Symbol('account')
const congregationContext = Symbol('congregation')
vi.mock('~/shared/auth/route-context.server', () => ({
  permissionsContext,
  currentAccountContext,
  congregationContext,
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) => fn({}),
}))
vi.mock('~/features/authentication/index.server', () => ({
  getSession: async () => ({ flash: vi.fn() }),
  commitSession: async () => 'session',
}))
const addMeeting = vi.fn()
vi.mock('~/features/events/server/attendance-meetings.server', () => ({
  addMeeting: (...args: unknown[]) => addMeeting(...args),
}))

const { action } = await import('./add-meeting')
const { ProgrammeExistsError } = await import('~/features/events/server/programme-creation.server')
const { NotFoundError, ValidationError } = await import('~/shared/errors/app-error.server')

function contextWith(permissions: Permission[]) {
  const values = new Map<symbol, unknown>([
    [permissionsContext, new Set(permissions)],
    [currentAccountContext, { id: 9, congregationId: 3 }],
    [congregationContext, { timezone: 'Europe/Paris' }],
  ])
  return { get: (key: symbol) => values.get(key) } as never
}

function post(fields: Record<string, string>, permissions: Permission[] = [Permission.CanCorrectAttendance]) {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.set(key, value)
  return action({
    request: new Request('http://localhost/attendance/meetings/new', { method: 'POST', body }),
    context: contextWith(permissions),
    params: {},
  } as never)
}

const FIELDS = { templateId: '4', day: '2026-03-05', startTime: '19:00', endTime: '20:45' }

// What a thrown redirect or a returned answer comes back as.
async function settle(answer: Promise<unknown>) {
  try {
    return await answer
  } catch (thrown) {
    return thrown
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  addMeeting.mockResolvedValue({ id: 71 })
})

describe('adding a meeting from the attendance page', () => {
  it('is for whoever corrects attendance, never a recorder', async () => {
    const answer = (await settle(
      post(FIELDS, [Permission.CanRecordAttendance, Permission.CanViewAttendance]),
    )) as Response

    expect(answer.headers.get('Location')).toBe('/attendance')
    expect(addMeeting).not.toHaveBeenCalled()
  })

  it('adds it, then opens it on the attendance page of its service year', async () => {
    const answer = (await settle(post(FIELDS))) as Response

    expect(addMeeting.mock.calls[0]?.[1]).toEqual({
      templateId: 4,
      day: '2026-03-05',
      startTime: '19:00',
      endTime: '20:45',
    })
    expect(addMeeting.mock.calls[0]?.[2]).toEqual({ congregationId: 3, timezone: 'Europe/Paris', actorId: 9 })
    // March 2026 belongs to the service year 2025–2026.
    expect(answer.headers.get('Location')).toBe('/attendance?year=2025&meeting=71')
  })

  it('leaves blank hours to the server, which takes the type’s', async () => {
    await settle(post({ ...FIELDS, startTime: '', endTime: '' }))

    expect(addMeeting.mock.calls[0]?.[1]).toEqual({ templateId: 4, day: '2026-03-05' })
  })

  it('refuses a form without a type or a day, under their fields', async () => {
    const answer = (await settle(post({ templateId: '', day: '' }))) as { data: { errors: object } }

    expect(Object.keys(answer.data.errors).sort()).toEqual(['day', 'templateId'])
    expect(addMeeting).not.toHaveBeenCalled()
  })

  it('says under its field what the server refused', async () => {
    addMeeting.mockRejectedValue(new ValidationError('startTime', 'Indiquez ses horaires'))

    const answer = (await settle(post(FIELDS))) as { data: { errors: object } }

    expect(answer.data.errors).toEqual({ startTime: 'Indiquez ses horaires' })
  })

  it('refuses a day the type already has a meeting on, under the day, with where to open that one', async () => {
    addMeeting.mockRejectedValue(new ProgrammeExistsError(12))

    const answer = (await settle(post(FIELDS))) as {
      data: { errors: Record<string, string>; existing: string }
      init: { status: number }
    }

    expect(Object.keys(answer.data.errors)).toEqual(['day'])
    expect(answer.data.existing).toBe('/attendance?year=2025&meeting=12')
    expect(answer.init.status).toBe(409)
  })

  // A service year starts in September: the page the meeting opens on is the one it is counted in.
  it('opens a meeting of early September in the year starting then, one of late August in the one before', async () => {
    addMeeting.mockResolvedValueOnce({ id: 1 }).mockResolvedValueOnce({ id: 2 })

    const september = (await settle(post({ ...FIELDS, day: '2026-09-03' }))) as Response
    const august = (await settle(post({ ...FIELDS, day: '2026-08-27' }))) as Response

    expect(september.headers.get('Location')).toBe('/attendance?year=2026&meeting=1')
    expect(august.headers.get('Location')).toBe('/attendance?year=2025&meeting=2')
  })

  // The page reaches no service year before 2000: a meeting added there could never be opened again.
  it('refuses a day before the first service year the page shows', async () => {
    const answer = (await settle(post({ ...FIELDS, day: '1999-10-14' }))) as { data: { errors: object } }

    expect(Object.keys(answer.data.errors)).toEqual(['day'])
    expect(addMeeting).not.toHaveBeenCalled()
  })

  it('takes the first day of that service year, never the day before', async () => {
    const before = (await settle(post({ ...FIELDS, day: '2000-08-31' }))) as { data: { errors: object } }
    await settle(post({ ...FIELDS, day: '2000-09-01' }))

    expect(Object.keys(before.data.errors)).toEqual(['day'])
    expect(addMeeting.mock.calls.map(call => (call[1] as { day: string }).day)).toEqual(['2000-09-01'])
  })

  it('says under the type a type gone meanwhile', async () => {
    addMeeting.mockRejectedValue(new NotFoundError('EventTemplate', 4))

    const answer = (await settle(post(FIELDS))) as { data: { errors: object }; init: { status: number } }

    expect(Object.keys(answer.data.errors)).toEqual(['templateId'])
    expect(answer.init.status).toBe(404)
  })

  // Every refusal shows somewhere: one about a field the dialog does not have goes under the type.
  it('shows a refusal about a field the dialog does not have under the type', async () => {
    addMeeting
      .mockRejectedValueOnce(new ValidationError('audience', 'Pour qui ?'))
      .mockRejectedValueOnce(new ValidationError('lastDay', 'Jusqu’à quand ?'))

    const audience = (await settle(post(FIELDS))) as { data: { errors: object } }
    const lastDay = (await settle(post(FIELDS))) as { data: { errors: object } }

    expect(audience.data.errors).toEqual({ templateId: 'Pour qui ?' })
    expect(lastDay.data.errors).toEqual({ templateId: 'Jusqu’à quand ?' })
  })
})
