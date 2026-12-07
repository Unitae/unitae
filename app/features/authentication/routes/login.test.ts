import { beforeEach, describe, expect, it, vi } from 'vitest'

// The sign-in action up to its rate-limit gate, with Redis replaced by in-memory counters that can be made to fail.
// The tests observe which message the sign-in page shows, not the calls made.
const { counters, flashes, redisState } = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  flashes: [] as { kind: string; message: string }[],
  redisState: { down: false },
}))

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

vi.mock('~/features/authentication/server/session.server', () => ({
  getSession: vi.fn(() =>
    Promise.resolve({
      flash: (kind: string, message: string) => {
        flashes.push({ kind, message })
      },
      get: vi.fn(() => undefined),
    }),
  ),
  commitSession: vi.fn(() => Promise.resolve('__session=committed')),
  destroySession: vi.fn(() => Promise.resolve('__session=destroyed')),
  establishAuthenticatedSession: vi.fn(() => Promise.resolve()),
}))

const { action } = await import('./login')
const m = await import('~/i18n/paraglide/messages')

const CLIENT_IP = '203.0.113.7'

function signIn() {
  return action({
    request: new Request('https://unitae.example.test/login', {
      method: 'POST',
      headers: { 'x-unitae-client-ip': CLIENT_IP },
      body: new URLSearchParams({ email: 'someone@example.com', password: 'Mot-de-passe-42' }),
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

describe('sign-in page', () => {
  it('says too many attempts once the per-client budget is used up', async () => {
    // The default per-client limit is 10 attempts in the window: the next one is the eleventh.
    counters.set(`login_fail:ip:${CLIENT_IP}`, 10)

    await signIn()

    expect(flashes).toEqual([{ kind: 'error', message: m.auth_login_rate_limit_error() }])
  })

  it('says the service is unavailable, not too many attempts, when Redis cannot be reached', async () => {
    redisState.down = true

    await signIn()

    expect(flashes).toEqual([{ kind: 'error', message: m.auth_service_unavailable_error() }])
  })
})
