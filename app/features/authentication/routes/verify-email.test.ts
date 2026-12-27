import { beforeEach, describe, expect, it, vi } from 'vitest'

const { state, flashes } = vi.hoisted(() => ({
  state: {
    session: {} as Record<string, string>,
    account: null as Record<string, unknown> | null,
    lastSentAt: null as Date | null,
    gate: { limited: false } as object,
    linkLeaves: true,
  },
  flashes: [] as [string, string][],
}))

vi.mock('~/features/authentication/server/session.server', () => ({
  getSession: vi.fn(async () => ({
    get: (key: string) => state.session[key],
    flash: (kind: string, message: string) => flashes.push([kind, message]),
  })),
  commitSession: vi.fn(async () => '__session=committed'),
  destroySession: vi.fn(async () => '__session='),
}))
vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { userAccount: { findUnique: vi.fn(async () => state.account) } },
}))
vi.mock('~/shared/domain/congregation.server', () => ({ getCongregationBrand: vi.fn(async () => null) }))
vi.mock('~/features/authentication/server/email-verification.server', () => ({
  getLatestVerificationToken: vi.fn(async () => state.lastSentAt && { createdAt: state.lastSentAt }),
}))
vi.mock('~/features/authentication/server/rate-limit.server', () => ({
  guardVerificationEmail: vi.fn(async () => state.gate),
}))
vi.mock('~/features/authentication/server/send-verification-link.server', () => ({
  sendVerificationLink: vi.fn(async () => state.linkLeaves),
}))

const { action, loader } = await import('./verify-email')
const { guardVerificationEmail } = await import('~/features/authentication/server/rate-limit.server')
const { sendVerificationLink } = await import('~/features/authentication/server/send-verification-link.server')
const m = await import('~/i18n/paraglide/messages')

const args = () =>
  ({ request: new Request('https://unitae.example.test/verify-email', { method: 'POST' }), params: {} }) as never

/** Asks for another link, and returns where the answer leads. */
async function ask(): Promise<string | null> {
  const response = await (action(args()) as Promise<Response>).catch((thrown: Response) => thrown)
  return response.headers.get('Location')
}

beforeEach(() => {
  vi.clearAllMocks()
  flashes.length = 0
  Object.assign(state, {
    session: { userId: '42', sessionEpoch: '3' },
    account: { email: 'admin@example.test', active: true, emailVerifiedAt: null, sessionEpoch: 3 },
    lastSentAt: null,
    gate: { limited: false },
    linkLeaves: true,
  })
})

describe('asking for another confirmation link', () => {
  it('sends it to the signed-in account and says so', async () => {
    expect(await ask()).toBe('/verify-email')

    expect(guardVerificationEmail).toHaveBeenCalledWith('admin@example.test')
    expect(sendVerificationLink).toHaveBeenCalledWith(42)
    expect(flashes).toEqual([['success', m.verify_email_resent()]])
  })

  it('says when it did not leave', async () => {
    state.linkLeaves = false

    await ask()

    expect(flashes).toEqual([['error', m.auth_email_send_error()]])
  })

  it('asks to wait within a minute of the last one', async () => {
    state.lastSentAt = new Date(Date.now() - 30_000)

    await ask()

    expect(sendVerificationLink).not.toHaveBeenCalled()
    expect(flashes).toEqual([['error', m.verify_email_rate_limited()]])
  })

  it.each([
    ['rate-limited', m.auth_day_limit_error()],
    ['unavailable', m.auth_service_unavailable_error()],
  ])('sends nothing when the limit answers %s', async (reason, message) => {
    state.gate = { limited: true, reason }

    await ask()

    expect(sendVerificationLink).not.toHaveBeenCalled()
    expect(flashes).toEqual([['error', message]])
  })

  it.each([
    ['nobody is signed in', { session: {} }, '/login'],
    ['the account is gone', { account: null }, '/login'],
    ['the account is deactivated', { account: { active: false, emailVerifiedAt: null, sessionEpoch: 3 } }, '/login'],
    ['the session was ended', { account: { active: true, emailVerifiedAt: null, sessionEpoch: 4 } }, '/login'],
    ['the address is confirmed', { account: { active: true, emailVerifiedAt: new Date(), sessionEpoch: 3 } }, '/'],
  ])('sends nothing when %s', async (_case, change, destination) => {
    Object.assign(state, change)

    expect(await ask()).toBe(destination)
    expect(sendVerificationLink).not.toHaveBeenCalled()
  })
})

describe('the page', () => {
  // It must not tell someone to look for an e-mail that never left.
  it.each([
    [null, false],
    [new Date(), true],
  ])('knows whether a link was sent: %s', async (lastSentAt, linkSent) => {
    state.lastSentAt = lastSentAt

    expect(await loader(args())).toMatchObject({ data: { linkSent } })
  })
})
