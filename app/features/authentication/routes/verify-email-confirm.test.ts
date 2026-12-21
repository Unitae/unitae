import { beforeEach, describe, expect, it, vi } from 'vitest'

// In-memory token "database": verify reads it, consume removes the row — so tests assert on
// observable token state (still valid vs. burnt) rather than on spy call counts.
type Account = { id: number; email: string; active: boolean; emailVerifiedAt: Date | null; congregationId: number }

const { tokenStore, sessionData, state, audit } = vi.hoisted(() => ({
  tokenStore: new Map<string, Account>(),
  sessionData: new Map<string, string>(),
  state: { twoFactor: false, urlCongregation: null as { id: number; slug: string } | null, lostRace: false },
  audit: vi.fn(),
}))

vi.mock('~/features/authentication/server/email-verification.server', () => ({
  verifyEmailVerificationToken: vi.fn(async (token: string) => tokenStore.get(token) ?? null),
  consumeEmailVerificationToken: vi.fn(async (token: string) => tokenStore.delete(token) && !state.lostRace),
}))

vi.mock('~/features/authentication/server/session.server', () => ({
  getSession: vi.fn(async () => ({
    get: (key: string) => sessionData.get(key),
    set: (key: string, value: string) => sessionData.set(key, value),
    unset: (key: string) => sessionData.delete(key),
  })),
  commitSession: vi.fn(async () => '__session=committed'),
  establishAuthenticatedSession: vi.fn(async (session: { set: (k: string, v: string) => void }, userId: number) =>
    session.set('userId', String(userId)),
  ),
}))

vi.mock('~/features/authentication/server/two-factor-status.server', () => ({
  isTwoFactorEnabled: vi.fn(async () => state.twoFactor),
}))

vi.mock('~/shared/domain/audit.server', () => ({ AuditAction: { UserLogin: 'user.login' }, audit }))

vi.mock('~/shared/domain/congregation.server', () => ({
  getCongregationBrand: vi.fn(async () => 'Assemblée des Lilas'),
  resolveCongregationFromRequest: vi.fn(async () => state.urlCongregation),
}))

const { action, isConfirmable, loader } = await import('./verify-email-confirm')
const { verifyEmailVerificationToken } = await import('~/features/authentication/server/email-verification.server')

const request = new Request('https://unitae.app/verify-email/abc')
const account: Account = { id: 7, email: 'user@example.com', active: true, emailVerifiedAt: null, congregationId: 3 }

beforeEach(() => {
  tokenStore.clear()
  sessionData.clear()
  Object.assign(state, { twoFactor: false, urlCongregation: null, lostRace: false })
  vi.clearAllMocks()
})

function confirm(token: string) {
  return action({ request, params: { token } } as Parameters<typeof action>[0])
}

// Redirects are thrown Responses in react-router; capture the Response so tests can inspect it.
async function captureRedirect(run: () => Promise<unknown>): Promise<Response> {
  try {
    const result = await run()
    throw new Error(`expected a redirect Response, got a normal return: ${JSON.stringify(result)}`)
  } catch (thrown) {
    if (thrown instanceof Response) return thrown
    throw thrown
  }
}

describe('verify-email-confirm loader', () => {
  it('reports a valid token WITHOUT consuming it (prefetch-safe)', async () => {
    tokenStore.set('good', account)

    const result = await loader({ request, params: { token: 'good' } } as Parameters<typeof loader>[0])

    expect(result).toEqual({ valid: true, email: 'user@example.com', congregation: 'Assemblée des Lilas' })
    // The token survives the GET — a subsequent verification still resolves the user.
    expect(await verifyEmailVerificationToken('good')).not.toBeNull()
  })

  it('reports an invalid token', async () => {
    const result = await loader({ request, params: { token: 'missing' } } as Parameters<typeof loader>[0])

    expect(result).toEqual({ valid: false, email: null, congregation: 'Assemblée des Lilas' })
  })
})

describe('a link that cannot be used here', () => {
  it.each([
    ['a deactivated account', { ...account, active: false }, null],
    ['an address already verified', { ...account, emailVerifiedAt: new Date() }, null],
    ["another congregation's address", account, { id: 4, slug: 'other' }],
  ])('is refused for %s, without burning it', async (_case, holder, urlCongregation) => {
    tokenStore.set('good', holder)
    state.urlCongregation = urlCongregation

    const page = await loader({ request, params: { token: 'good' } } as Parameters<typeof loader>[0])

    expect(page).toMatchObject({ valid: false, email: null })
    expect(await confirm('good')).toEqual({ valid: false })
    expect(sessionData.size).toBe(0)
    expect(tokenStore.has('good')).toBe(true)
  })
})

describe('isConfirmable', () => {
  it('shows the confirm form when the GET validated the token and there is no action yet', () => {
    expect(isConfirmable({ valid: true }, undefined)).toBe(true)
  })

  it('hides the form when the token became invalid between the GET and the POST', () => {
    // e.g. the token expired or was consumed after the page loaded.
    expect(isConfirmable({ valid: true }, { valid: false })).toBe(false)
  })

  it('hides the form when the GET already found the token invalid', () => {
    expect(isConfirmable({ valid: false }, undefined)).toBe(false)
  })
})

describe('verify-email-confirm action', () => {
  it('signs the person in and opens the app', async () => {
    tokenStore.set('good', account)
    state.urlCongregation = { id: 3, slug: 'lilas' }

    const response = await captureRedirect(() => confirm('good'))

    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/')
    expect(response.headers.get('Set-Cookie')).toContain('__session=')
    expect(sessionData.get('userId')).toBe('7')
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user.login', congregationId: 3, actorId: 7, entityId: 7 }),
    )
    // The token is now burnt.
    expect(tokenStore.has('good')).toBe(false)
  })

  it('replaces the session of someone else signed in on this browser', async () => {
    tokenStore.set('good', account)
    sessionData.set('userId', '99')

    await captureRedirect(() => confirm('good'))

    expect(sessionData.get('userId')).toBe('7')
  })

  it('asks for the second step instead of signing in when the account has one', async () => {
    tokenStore.set('good', account)
    sessionData.set('userId', '99')
    state.twoFactor = true

    const response = await captureRedirect(() => confirm('good'))

    expect(response.headers.get('Location')).toBe('/login/2fa')
    expect(sessionData.get('pending2faUserId')).toBe('7')
    expect(sessionData.has('userId')).toBe(false)
    expect(audit).not.toHaveBeenCalled()
  })

  it('redirects home without a new sign-in when the owner is already signed in', async () => {
    tokenStore.set('good', account)
    sessionData.set('userId', '7')

    const response = await captureRedirect(() => confirm('good'))

    expect(response.headers.get('Location')).toBe('/')
    expect(tokenStore.has('good')).toBe(false)
    expect(audit).not.toHaveBeenCalled()
  })

  it('does not sign in when another press used the link first', async () => {
    tokenStore.set('good', account)
    state.lostRace = true

    expect(await confirm('good')).toEqual({ valid: false })
    expect(sessionData.size).toBe(0)
  })

  it('does not consume an invalid token', async () => {
    tokenStore.set('good', account)

    expect(await confirm('missing')).toEqual({ valid: false })
    // The unrelated valid token is untouched.
    expect(tokenStore.has('good')).toBe(true)
  })
})
