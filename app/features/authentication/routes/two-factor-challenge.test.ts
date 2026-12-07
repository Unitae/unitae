import { beforeEach, describe, expect, it, vi } from 'vitest'

// The second-step action up to its rate-limit gate, with Redis replaced by in-memory counters that can be made to
// fail. The tests observe which message the challenge page shows, not the calls made.
const { counters, flashes, redisState } = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  flashes: [] as { kind: string; message: string }[],
  redisState: { down: false },
}))

const PENDING_USER_ID = 42

vi.mock('~/shared/infra/redis.server', () => ({
  redisRateLimit: {
    eval: vi.fn((_script: string, _keys: number, key: string) => {
      if (redisState.down) return Promise.reject(new Error('connection refused'))
      const count = (counters.get(key) ?? 0) + 1
      counters.set(key, count)
      return Promise.resolve(count)
    }),
    del: vi.fn(() => Promise.resolve(1)),
  },
}))

vi.mock('~/shared/infra/logger.server', () => ({
  default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {},
}))

vi.mock('~/shared/domain/congregation.server', () => ({
  resolveCongregationFromRequest: vi.fn(() => Promise.resolve(null)),
  getCongregationBrand: vi.fn(() => Promise.resolve(null)),
}))

vi.mock('~/shared/domain/audit.server', () => ({
  AuditAction: { TwoFactorChallengeFailed: 'two_factor.challenge.failed' },
  audit: vi.fn(),
}))

vi.mock('~/features/authentication/server/verify-two-factor-challenge.server', () => ({
  verifyTwoFactorChallenge: vi.fn(() => Promise.resolve(false)),
}))

vi.mock('~/features/authentication/server/session.server', () => ({
  getSession: vi.fn(() =>
    Promise.resolve({
      flash: (kind: string, message: string) => {
        flashes.push({ kind, message })
      },
      get: vi.fn((key: string) => (key === 'pending2faUserId' ? String(PENDING_USER_ID) : undefined)),
    }),
  ),
  commitSession: vi.fn(() => Promise.resolve('__session=committed')),
  destroySession: vi.fn(() => Promise.resolve('__session=destroyed')),
  establishAuthenticatedSession: vi.fn(() => Promise.resolve()),
}))

const { action } = await import('./two-factor-challenge')
const m = await import('~/i18n/paraglide/messages')

function submitCode() {
  return action({
    request: new Request('https://unitae.example.test/login/two-factor', {
      method: 'POST',
      body: new URLSearchParams({ code: '123456' }),
    }),
    params: {},
    context: {},
  } as Parameters<typeof action>[0])
}

beforeEach(() => {
  counters.clear()
  flashes.length = 0
  redisState.down = false
})

describe('two-factor challenge page', () => {
  it('says too many attempts once the per-account budget is used up', async () => {
    // The default per-account limit is 5 attempts: the next one is the sixth.
    counters.set(`two_factor_fail:user:${PENDING_USER_ID}`, 5)

    await submitCode()

    expect(flashes).toEqual([{ kind: 'error', message: m.auth_2fa_challenge_rate_limit_error() }])
  })

  it('says the service is unavailable, not too many attempts, when Redis cannot be reached', async () => {
    redisState.down = true

    await submitCode()

    expect(flashes).toEqual([{ kind: 'error', message: m.auth_service_unavailable_error() }])
  })
})
