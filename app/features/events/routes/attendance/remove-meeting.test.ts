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
const removeMeeting = vi.fn()
const flash = vi.fn()
vi.mock('~/features/authentication/index.server', () => ({
  getSession: async () => ({ flash }),
  commitSession: async () => 'session',
}))
vi.mock('~/features/events/server/attendance-meetings.server', () => ({
  removeMeeting: (...args: unknown[]) => removeMeeting(...args),
}))

const { action } = await import('./remove-meeting')
const { ConflictError } = await import('~/shared/errors/app-error.server')

function contextWith(permissions: Permission[]) {
  const values = new Map<symbol, unknown>([
    [permissionsContext, new Set(permissions)],
    [currentAccountContext, { id: 9, congregationId: 3 }],
    [congregationContext, { timezone: 'Europe/Paris' }],
  ])
  return { get: (key: symbol) => values.get(key) } as never
}

function post(permissions: Permission[] = [Permission.CanCorrectAttendance]) {
  return action({
    request: new Request('http://localhost/attendance/meetings/71/remove', { method: 'POST' }),
    context: contextWith(permissions),
    params: { id: '71' },
  } as never)
}

async function settle(answer: Promise<unknown>) {
  try {
    return await answer
  } catch (thrown) {
    return thrown
  }
}

// An answer as `data()` wraps it, or as returned plainly.
const payload = (answer: unknown) => (answer as { data?: unknown }).data ?? answer

beforeEach(() => {
  vi.resetAllMocks()
  removeMeeting.mockResolvedValue(true)
})

describe('removing a meeting from the attendance page', () => {
  it('is for whoever corrects attendance, never a recorder', async () => {
    const answer = (await settle(post([Permission.CanRecordAttendance, Permission.CanViewAttendance]))) as Response

    expect(answer.headers.get('Location')).toBe('/attendance')
    expect(removeMeeting).not.toHaveBeenCalled()
  })

  it('removes it', async () => {
    expect(payload(await settle(post()))).toEqual({ ok: true })
    expect(removeMeeting.mock.calls[0]?.slice(1)).toEqual([
      71,
      { congregationId: 3, timezone: 'Europe/Paris', actorId: 9 },
    ])
  })

  // The panel holding the menu closes once the page reloads without it: the layout says what became of it.
  it('says it is gone when it no longer exists, never that it was removed', async () => {
    removeMeeting.mockResolvedValue(false)

    expect(payload(await settle(post()))).toMatchObject({ ok: false })
    expect(flash.mock.calls.map(([kind]) => kind)).toEqual(['error'])
  })

  it('says it was removed once the page reloads', async () => {
    await settle(post())

    expect(flash.mock.calls.map(([kind]) => kind)).toEqual(['success'])
  })

  // Answered as a success, so the page reloads: the menu then offers what the meeting now allows.
  it('says why it is refused, and lets the page reload', async () => {
    removeMeeting.mockRejectedValue(new ConflictError('Cette réunion a un planning.'))

    const answer = await settle(post())

    expect(payload(answer)).toEqual({ ok: false, message: 'Cette réunion a un planning.' })
    expect((answer as { init?: { status?: number } }).init?.status ?? 200).toBe(200)
  })
})
