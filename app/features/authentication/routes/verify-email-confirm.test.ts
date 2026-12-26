import { beforeEach, describe, expect, it, vi } from 'vitest'

// In-memory token "database": verify reads it, consume marks its account's address as verified — so tests
// assert on observable state (still usable vs. spent) rather than on spy call counts.
type Account = { id: number; email: string; active: boolean; emailVerifiedAt: Date | null; congregationId: number }

const { tokenStore, sessionData, state, audit, logger } = vi.hoisted(() => ({
  tokenStore: new Map<string, Account>(),
  sessionData: new Map<string, string>(),
  state: {
    twoFactor: false,
    urlCongregation: null as { id: number; slug: string } | null,
    lostRace: false,
    verified: true,
    signInFails: false,
  },
  audit: vi.fn(),
  logger: { info: vi.fn(), error: vi.fn() },
}))

vi.mock('~/features/authentication/server/email-verification.server', () => ({
  verifyEmailVerificationToken: vi.fn(async (token: string) => tokenStore.get(token) ?? null),
  consumeEmailVerificationToken: vi.fn(async (token: string) => {
    const account = tokenStore.get(token)
    if (account == null || account.emailVerifiedAt != null || state.lostRace) return false
    tokenStore.set(token, { ...account, emailVerifiedAt: new Date() })
    return true
  }),
  isEmailVerified: vi.fn(async () => state.verified),
}))

vi.mock('~/shared/infra/logger.server', () => ({ default: logger }))

vi.mock('~/features/authentication/server/session.server', () => ({
  getSession: vi.fn(async () => ({
    get: (key: string) => sessionData.get(key),
    set: (key: string, value: string) => sessionData.set(key, value),
    unset: (key: string) => sessionData.delete(key),
    flash: (key: string, value: string) => sessionData.set(key, value),
  })),
  // The cookie carries what the session held when committed, so a test can tell what the browser got.
  commitSession: vi.fn(async () => `__session=${JSON.stringify(Object.fromEntries(sessionData))}`),
  establishAuthenticatedSession: vi.fn((session: { set: (k: string, v: string) => void }, userId: number) => {
    if (state.signInFails) return Promise.reject(new Error('connection lost'))
    session.set('userId', String(userId))
    return Promise.resolve()
  }),
}))

vi.mock('~/features/authentication/server/two-factor-status.server', () => ({
  isTwoFactorEnabled: vi.fn(async () => state.twoFactor),
}))

vi.mock('~/shared/domain/audit.server', () => ({ AuditAction: { UserLogin: 'user.login' }, audit }))

vi.mock('~/shared/domain/congregation.server', () => ({
  getCongregationBrand: vi.fn(async () => 'Assemblée des Lilas'),
  resolveCongregationFromRequest: vi.fn(async () => state.urlCongregation),
}))

const m = await import('~/i18n/paraglide/messages')
const { action, isConfirmable, loader } = await import('./verify-email-confirm')

const request = new Request('https://unitae.app/verify-email/abc')
const account: Account = { id: 7, email: 'user@example.com', active: true, emailVerifiedAt: null, congregationId: 3 }

beforeEach(() => {
  tokenStore.clear()
  sessionData.clear()
  Object.assign(state, { twoFactor: false, urlCongregation: null, lostRace: false, verified: true, signInFails: false })
  vi.clearAllMocks()
})

/** Whether the link has verified its address, and so can no longer sign anyone in. */
function isSpent(token: string): boolean {
  return tokenStore.get(token)?.emailVerifiedAt != null
}

function confirm(token: string) {
  return action({ request, params: { token } } as Parameters<typeof action>[0])
}

function cookieOf(response: Response): string {
  return (response.headers.get('Set-Cookie') ?? '').replace('__session=', '')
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

    expect(result).toEqual({
      valid: true,
      confirmed: false,
      email: 'user@example.com',
      congregation: 'Assemblée des Lilas',
    })
    // The token survives the GET — a subsequent verification still resolves the user.
    expect(isSpent('good')).toBe(false)
  })

  it('reports an invalid token', async () => {
    const result = await loader({ request, params: { token: 'missing' } } as Parameters<typeof loader>[0])

    expect(result).toEqual({
      valid: false,
      confirmed: false,
      email: null,
      congregation: 'Assemblée des Lilas',
    })
  })

  it('says the address is confirmed when the link was used before, without naming the address', async () => {
    tokenStore.set('used', { ...account, emailVerifiedAt: new Date() })

    const result = await loader({ request, params: { token: 'used' } } as Parameters<typeof loader>[0])

    expect(result).toEqual({ valid: false, confirmed: true, email: null, congregation: 'Assemblée des Lilas' })
    expect(sessionData.size).toBe(0)
  })
})

describe('a link that cannot be used here', () => {
  it.each([
    ['a deactivated account', { ...account, active: false }, null],
    [
      'a deactivated account whose address is verified',
      { ...account, active: false, emailVerifiedAt: new Date() },
      null,
    ],
    ["another congregation's address", account, { id: 4, slug: 'other' }],
  ])('is refused for %s, without burning it', async (_case, holder, urlCongregation) => {
    tokenStore.set('good', holder)
    state.urlCongregation = urlCongregation

    const page = await loader({ request, params: { token: 'good' } } as Parameters<typeof loader>[0])

    expect(page).toMatchObject({ valid: false, confirmed: false, email: null })
    expect(await confirm('good')).toEqual({ valid: false })
    expect(sessionData.size).toBe(0)
    expect(tokenStore.get('good')).toBe(holder)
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
    // Left by someone else's unfinished two-step sign-in on this browser.
    sessionData.set('pending2faUserId', '99')

    const response = await captureRedirect(() => confirm('good'))

    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/')
    expect(response.headers.get('Set-Cookie')).toContain('__session=')
    expect(sessionData.get('userId')).toBe('7')
    expect(sessionData.has('pending2faUserId')).toBe(false)
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user.login', congregationId: 3, actorId: 7, entityId: 7 }),
    )
    // The link is now spent.
    expect(isSpent('good')).toBe(true)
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
    expect(JSON.parse(cookieOf(response))).toEqual({ pending2faUserId: '7' })
    expect(audit).not.toHaveBeenCalled()
    expect(isSpent('good')).toBe(true)
  })

  it('redirects home without a new sign-in when the owner is already signed in', async () => {
    tokenStore.set('good', account)
    sessionData.set('userId', '7')

    const response = await captureRedirect(() => confirm('good'))

    expect(response.headers.get('Location')).toBe('/')
    expect(isSpent('good')).toBe(true)
    expect(audit).not.toHaveBeenCalled()
  })

  describe('when another press used the link first', () => {
    it('sends a second press to sign in, and opens no session', async () => {
      tokenStore.set('good', account)
      await captureRedirect(() => confirm('good'))
      sessionData.clear()
      audit.mockClear()

      const response = await captureRedirect(() => confirm('good'))

      expect(response.headers.get('Location')).toBe('/login')
      expect(JSON.parse(cookieOf(response))).toEqual({ success: m.verify_email_confirmed() })
      expect(audit).not.toHaveBeenCalled()
    })

    it('sends the person to sign in, saying the address is confirmed', async () => {
      tokenStore.set('good', account)
      sessionData.set('userId', '99')
      state.lostRace = true

      const response = await captureRedirect(() => confirm('good'))

      expect(response.headers.get('Location')).toBe('/login')
      expect(JSON.parse(cookieOf(response))).toEqual({ success: m.verify_email_confirmed() })
      expect(audit).not.toHaveBeenCalled()
      expect(logger.info).toHaveBeenCalled()
    })

    it('opens the app when the owner is already signed in', async () => {
      tokenStore.set('good', account)
      sessionData.set('userId', '7')
      state.lostRace = true

      const response = await captureRedirect(() => confirm('good'))

      expect(response.headers.get('Location')).toBe('/')
      expect(response.headers.get('Set-Cookie')).toBeNull()
    })

    it('says the link is spent when the address is still not verified', async () => {
      tokenStore.set('good', account)
      state.lostRace = true
      state.verified = false

      expect(await confirm('good')).toEqual({ valid: false })
      expect(sessionData.size).toBe(0)
    })
  })

  it('sends the person to sign in when signing in fails after the link was spent', async () => {
    tokenStore.set('good', account)
    state.signInFails = true

    const response = await captureRedirect(() => confirm('good'))

    expect(response.headers.get('Location')).toBe('/login')
    expect(JSON.parse(cookieOf(response))).toEqual({ success: m.verify_email_confirmed() })
    expect(logger.error).toHaveBeenCalled()
    expect(audit).not.toHaveBeenCalled()
  })

  it('does not consume an invalid token', async () => {
    tokenStore.set('good', account)

    expect(await confirm('missing')).toEqual({ valid: false })
    // The unrelated valid token is untouched.
    expect(isSpent('good')).toBe(false)
  })
})
