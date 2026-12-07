import { beforeEach, describe, expect, it, vi } from 'vitest'

// The Security page's actions, with the database, the session store and the mailer replaced. The rate limiter runs
// on in-memory counters, and the password is a value the fake keeps: the tests assert on what the person sees and on
// whether the password changed, not on the calls made.

const { counters, account, sent } = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  account: { password: 'Ancien-mot-de-passe-1' },
  sent: [] as string[],
}))

vi.mock('~/shared/infra/redis.server', () => ({
  redisRateLimit: {
    eval: vi.fn((_script: string, _keys: number, key: string) => {
      const next = (counters.get(key) ?? 0) + 1
      counters.set(key, next)
      return Promise.resolve(next)
    }),
    del: vi.fn((key: string) => {
      counters.delete(key)
      return Promise.resolve(1)
    }),
  },
}))
vi.mock('~/shared/infra/logger.server', () => ({
  default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock('~/shared/infra/db.server', () => ({
  withScope: (_congregationId: number, fn: (tx: unknown) => unknown) => fn({}),
  unscopedDb: {},
}))
vi.mock('~/features/authentication/server/breach-scope.server', () => ({
  isAccountInBreachScope: vi.fn(() => Promise.resolve(false)),
}))
vi.mock('~/features/authentication/server/password-policy.server', () => ({
  checkNewPasswordPolicy: vi.fn(() => Promise.resolve(null)),
}))
vi.mock('~/features/authentication/server/change-account-password.server', () => ({
  changeAccountPassword: vi.fn((_id: number, current: string, next: string) => {
    if (current !== account.password) return Promise.resolve(false)
    account.password = next
    return Promise.resolve(true)
  }),
}))
vi.mock('~/features/authentication/server/session.server', () => ({
  getSession: vi.fn(() => Promise.resolve({ flash: vi.fn(), get: vi.fn() })),
  commitSession: vi.fn(() => Promise.resolve('__session=acting')),
  establishAuthenticatedSession: vi.fn(() => Promise.resolve()),
}))
vi.mock('~/shared/domain/audit.server', () => ({
  AuditAction: {
    PasswordChanged: 'password.changed',
    UserSessionsEnded: 'sessions.ended',
    TwoFactorEnabled: 'two_factor.enabled',
    TwoFactorDisabled: 'two_factor.disabled',
  },
  audit: vi.fn(),
}))
vi.mock('~/features/authentication/server/two-factor-status.server', () => ({
  getTwoFactorStatus: vi.fn(() => Promise.resolve({ enabled: false, enabledAt: null })),
}))
vi.mock('~/features/authentication/server/start-two-factor-enrollment.server', () => ({
  startTwoFactorEnrollment: vi.fn(() =>
    Promise.resolve({ secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/x', disarmed: false }),
  ),
}))
vi.mock('~/features/authentication/server/verify-two-factor-challenge.server', () => ({
  verifyTwoFactorChallenge: vi.fn(() => Promise.resolve(true)),
}))
vi.mock('~/features/authentication/server/send-two-factor-changed-email.server', () => ({
  sendTwoFactorChangedEmail: vi.fn((_id: number, change: string) => {
    sent.push(change)
    return Promise.resolve(true)
  }),
}))

const { routeContext, formRequest } = await import('~/tests/helpers/route-action')
const { action } = await import('./security')
const m = await import('~/i18n/paraglide/messages')
const { getTwoFactorStatus } = await import('~/features/authentication/server/two-factor-status.server')
const { startTwoFactorEnrollment } = await import('~/features/authentication/server/start-two-factor-enrollment.server')
const { redisRateLimit } = await import('~/shared/infra/redis.server')
const { verifyTwoFactorChallenge } = await import('~/features/authentication/server/verify-two-factor-challenge.server')

const NEW_PASSWORD = 'Nouveau-mot-de-passe-42'

function changePassword(current: string) {
  return outcome(() =>
    action({
      request: formRequest('https://unitae.example.test/me/security', {
        intent: 'password',
        password: current,
        new_password: NEW_PASSWORD,
        new_password_confirm: NEW_PASSWORD,
      }),
      context: routeContext([], { id: 7, congregationId: 1 }),
    } as never),
  )
}

// What an action answered: `data()` yields a value with its init rather than a Response, so both shapes are read here.
type Outcome = { status: number; body: unknown; setCookie: string | null }

async function outcome(run: () => unknown): Promise<Outcome> {
  const result = (await run()) as unknown
  if (result instanceof Response) {
    return { status: result.status, body: await result.json(), setCookie: result.headers.get('Set-Cookie') }
  }
  const { type, data, init } = result as { type: string; data: unknown; init?: ResponseInit }
  if (type !== 'DataWithResponseInit') throw new Error(`unexpected action result ${type}`)
  return {
    status: init?.status ?? 200,
    body: data,
    setCookie: new Headers(init?.headers).get('Set-Cookie'),
  }
}

function refusedWith(response: Outcome, message: string): boolean {
  return JSON.stringify(response.body).includes(message)
}

beforeEach(() => {
  counters.clear()
  sent.length = 0
  account.password = 'Ancien-mot-de-passe-1'
})

describe('changing the password is limited per account', () => {
  it('refuses the sixth current-password check, even a correct one, and leaves the password unchanged', async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await changePassword('mauvais-mot-de-passe')
      expect(response.status).toBe(400)
      expect(refusedWith(response, m.account_password_wrong())).toBe(true)
    }

    const sixth = await changePassword('Ancien-mot-de-passe-1')

    expect(sixth.status).toBe(400)
    expect(refusedWith(sixth, m.account_password_rate_limit_error())).toBe(true)
    expect(account.password).toBe('Ancien-mot-de-passe-1')
  })

  it('a correct attempt before the limit is accepted and gives the budget back', async () => {
    for (let attempt = 0; attempt < 4; attempt++) await changePassword('mauvais-mot-de-passe')

    const accepted = await changePassword('Ancien-mot-de-passe-1')

    expect(accepted.status).toBe(200)
    expect(account.password).toBe(NEW_PASSWORD)

    // A fresh budget: five more wrong checks are each judged as wrong, not as limited.
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(refusedWith(await changePassword('mauvais-mot-de-passe'), m.account_password_wrong())).toBe(true)
    }
  })
})

describe('restarting the second step on an enabled account', () => {
  it('tells the owner, as turning it off does, and leaves the acting session signed in', async () => {
    vi.mocked(getTwoFactorStatus).mockResolvedValueOnce({ enabled: true, enabledAt: new Date() } as never)
    vi.mocked(startTwoFactorEnrollment).mockResolvedValueOnce({
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/x',
      disarmed: true,
    })

    const response = await outcome(() =>
      action({
        request: formRequest('https://unitae.example.test/me/security', { intent: 'start', code: '123456' }),
        context: routeContext([], { id: 7, congregationId: 1 }),
      } as never),
    )

    expect(response.status).toBe(200)
    expect(response.setCookie).toBe('__session=acting')
    expect(sent).toEqual(['disabled'])
  })
})

describe('a Redis outage is not reported as too many attempts', () => {
  beforeEach(() => {
    vi.mocked(verifyTwoFactorChallenge).mockResolvedValue(true)
    vi.mocked(getTwoFactorStatus).mockResolvedValue({ enabled: false, enabledAt: null } as never)
  })

  it('a password change during an outage answers 503 with the outage message, and leaves the password unchanged', async () => {
    vi.mocked(redisRateLimit.eval).mockRejectedValueOnce(new Error('connection refused'))

    const response = await changePassword('Ancien-mot-de-passe-1')

    expect(response.status).toBe(503)
    expect(refusedWith(response, m.auth_service_unavailable_error())).toBe(true)
    expect(refusedWith(response, m.account_password_rate_limit_error())).toBe(false)
    expect(account.password).toBe('Ancien-mot-de-passe-1')
  })

  it('restarting the second step on an enabled account during an outage answers 503, with no new secret', async () => {
    vi.mocked(getTwoFactorStatus).mockResolvedValue({ enabled: true, enabledAt: new Date() } as never)
    vi.mocked(redisRateLimit.eval).mockRejectedValueOnce(new Error('connection refused'))

    const response = await twoFactorIntent('start', '123456')

    expect(response.status).toBe(503)
    expect(refusedWith(response, m.auth_service_unavailable_error())).toBe(true)
    expect(refusedWith(response, m.auth_2fa_challenge_rate_limit_error())).toBe(false)
    expect(refusedWith(response, 'JBSWY3DPEHPK3PXP')).toBe(false)
  })

  it('turning the second step off during an outage answers 503, and turns nothing off', async () => {
    vi.mocked(getTwoFactorStatus).mockResolvedValue({ enabled: true, enabledAt: new Date() } as never)
    vi.mocked(redisRateLimit.eval).mockRejectedValueOnce(new Error('connection refused'))

    const response = await twoFactorIntent('disable', '123456')

    expect(response.status).toBe(503)
    expect(refusedWith(response, m.auth_service_unavailable_error())).toBe(true)
    expect(refusedWith(response, m.auth_2fa_challenge_rate_limit_error())).toBe(false)
    expect(sent).toEqual([])
  })
})

describe('the second step is limited per account, for disabling and restarting', () => {
  beforeEach(() => {
    vi.mocked(getTwoFactorStatus).mockResolvedValue({ enabled: true, enabledAt: new Date() } as never)
  })

  it('after five wrong codes, disabling with the right code says too many attempts and turns nothing off', async () => {
    vi.mocked(verifyTwoFactorChallenge).mockResolvedValue(false)
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await twoFactorIntent('disable', '000000')
      expect(refusedWith(response, m.account_2fa_wrong_code())).toBe(true)
    }

    vi.mocked(verifyTwoFactorChallenge).mockResolvedValue(true)
    const sixth = await twoFactorIntent('disable', '123456')

    expect(sixth.status).toBe(400)
    expect(refusedWith(sixth, m.auth_2fa_challenge_rate_limit_error())).toBe(true)
    expect(sent).toEqual([])
  })

  it('after five wrong codes, restarting with the right code says too many attempts, and gives no new secret', async () => {
    vi.mocked(verifyTwoFactorChallenge).mockResolvedValue(false)
    for (let attempt = 0; attempt < 5; attempt++) {
      await twoFactorIntent('start', '000000')
    }

    vi.mocked(verifyTwoFactorChallenge).mockResolvedValue(true)
    const sixth = await twoFactorIntent('start', '123456')

    expect(sixth.status).toBe(400)
    expect(refusedWith(sixth, m.auth_2fa_challenge_rate_limit_error())).toBe(true)
    expect(refusedWith(sixth, 'JBSWY3DPEHPK3PXP')).toBe(false)
  })
})

function twoFactorIntent(intent: 'start' | 'disable', code: string) {
  return outcome(() =>
    action({
      request: formRequest('https://unitae.example.test/me/security', { intent, code }),
      context: routeContext([], { id: 7, congregationId: 1 }),
    } as never),
  )
}
