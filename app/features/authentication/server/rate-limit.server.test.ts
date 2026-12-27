import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/redis.server', () => ({
  redisRateLimit: {
    eval: vi.fn(),
    del: vi.fn(),
  },
}))

vi.mock('~/shared/infra/logger.server', () => ({
  default: {
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

const {
  guardLoginAttempt,
  releaseLoginAttempt,
  guardTwoFactorAttempt,
  releaseTwoFactorAttempts,
  guardPasswordResetRequest,
  guardRegistration,
  guardVerificationEmail,
  guardPasswordChangeAttempt,
  releasePasswordChangeAttempts,
} = await import('./rate-limit.server')
const { redisRateLimit: redis } = await import('~/shared/infra/redis.server')

beforeEach(() => {
  vi.resetAllMocks()
})

describe('guardLoginAttempt', () => {
  it('allows the attempt when both per-IP and global counts stay under their limits', async () => {
    // First eval = per-IP counter, second = global counter.
    vi.mocked(redis.eval).mockResolvedValueOnce(1).mockResolvedValueOnce(1)

    const result = await guardLoginAttempt('203.0.113.7')

    expect(result).toEqual({ limited: false })
  })

  it('allows the attempt exactly at the per-IP limit (boundary)', async () => {
    // Default per-IP max is 10 → a count of 10 is still allowed.
    vi.mocked(redis.eval).mockResolvedValueOnce(10).mockResolvedValueOnce(1)

    const result = await guardLoginAttempt('203.0.113.7')

    expect(result).toEqual({ limited: false })
  })

  it('blocks the attempt when the per-IP count exceeds the limit', async () => {
    // Count of 11 > default max 10.
    vi.mocked(redis.eval).mockResolvedValueOnce(11)

    const result = await guardLoginAttempt('203.0.113.7')

    expect(result).toEqual({ limited: true, reason: 'rate-limited' })
  })

  it('does not touch the global counter once the per-IP limit is exceeded', async () => {
    vi.mocked(redis.eval).mockResolvedValueOnce(11)

    await guardLoginAttempt('203.0.113.7')

    expect(redis.eval).toHaveBeenCalledTimes(1)
  })

  it('blocks the attempt when the global count exceeds the limit', async () => {
    // Per-IP under limit (1), global over default max 100.
    vi.mocked(redis.eval).mockResolvedValueOnce(1).mockResolvedValueOnce(101)

    const result = await guardLoginAttempt('203.0.113.7')

    expect(result).toEqual({ limited: true, reason: 'rate-limited' })
  })

  it('fails closed (blocks) when Redis is unavailable', async () => {
    vi.mocked(redis.eval).mockRejectedValue(new Error('Redis down'))

    const result = await guardLoginAttempt('203.0.113.7')

    expect(result).toEqual({ limited: true, reason: 'unavailable' })
  })

  it('buckets a missing IP under a shared "unknown" key', async () => {
    vi.mocked(redis.eval).mockResolvedValueOnce(1).mockResolvedValueOnce(1)

    await guardLoginAttempt(undefined)

    // eval(script, numKeys, key, ...args): the key is the third argument.
    const perIpKey = vi.mocked(redis.eval).mock.calls[0]?.[2]
    expect(perIpKey).toBe('login_fail:ip:unknown')
  })

  it('keys the per-IP counter on the provided IP', async () => {
    vi.mocked(redis.eval).mockResolvedValueOnce(1).mockResolvedValueOnce(1)

    await guardLoginAttempt('203.0.113.7')

    const perIpKey = vi.mocked(redis.eval).mock.calls[0]?.[2]
    expect(perIpKey).toBe('login_fail:ip:203.0.113.7')
  })
})

describe('releaseLoginAttempt', () => {
  it('decrements both the per-IP and global counters', async () => {
    vi.mocked(redis.eval).mockResolvedValue(0)

    await releaseLoginAttempt('203.0.113.7')

    const keys = vi.mocked(redis.eval).mock.calls.map(call => call[2])
    expect(keys).toContain('login_fail:ip:203.0.113.7')
    expect(keys).toContain('login_fail:global')
  })

  it('does not throw when Redis is unavailable', async () => {
    vi.mocked(redis.eval).mockRejectedValue(new Error('Redis down'))

    await expect(releaseLoginAttempt('203.0.113.7')).resolves.toBeUndefined()
  })
})

describe('guardTwoFactorAttempt', () => {
  it('allows the attempt while the per-account count stays under the limit', async () => {
    vi.mocked(redis.eval).mockResolvedValueOnce(1)

    expect(await guardTwoFactorAttempt(42)).toEqual({ limited: false })
  })

  it('allows the attempt exactly at the limit (boundary)', async () => {
    // Default per-account max is 5 → a count of 5 is still allowed.
    vi.mocked(redis.eval).mockResolvedValueOnce(5)

    expect(await guardTwoFactorAttempt(42)).toEqual({ limited: false })
  })

  it('blocks the attempt when the per-account count exceeds the limit', async () => {
    vi.mocked(redis.eval).mockResolvedValueOnce(6)

    expect(await guardTwoFactorAttempt(42)).toEqual({ limited: true, reason: 'rate-limited' })
  })

  it('keys the counter on the pending account', async () => {
    vi.mocked(redis.eval).mockResolvedValueOnce(1)

    await guardTwoFactorAttempt(42)

    expect(vi.mocked(redis.eval).mock.calls[0]?.[2]).toBe('two_factor_fail:user:42')
  })

  it('fails closed (blocks) when Redis is unavailable', async () => {
    vi.mocked(redis.eval).mockRejectedValue(new Error('Redis down'))

    expect(await guardTwoFactorAttempt(42)).toEqual({ limited: true, reason: 'unavailable' })
  })
})

describe('releaseTwoFactorAttempts', () => {
  it('deletes the per-account counter', async () => {
    vi.mocked(redis.del).mockResolvedValue(1)

    await releaseTwoFactorAttempts(42)

    expect(redis.del).toHaveBeenCalledWith('two_factor_fail:user:42')
  })

  it('does not throw when Redis is unavailable', async () => {
    vi.mocked(redis.del).mockRejectedValue(new Error('Redis down'))

    await expect(releaseTwoFactorAttempts(42)).resolves.toBeUndefined()
  })
})

// In-memory Redis counters that honour their TTL against a fake clock, so these tests assert on whether a request is
// allowed as time passes, not on calls to Redis.
type Counter = { count: number; expiresAt: number }
let counters: Map<string, Counter>
let now: number
const advanceMinutes = (minutes: number) => {
  now += minutes * 60_000
}

function installCounters(client: typeof redis) {
  counters = new Map()
  now = 0
  vi.mocked(client.eval).mockImplementation(((_script: string, _keys: number, key: string, ttlSeconds: number) => {
    const current = counters.get(key)
    const entry =
      current && current.expiresAt > now
        ? { ...current, count: current.count + 1 }
        : { count: 1, expiresAt: now + ttlSeconds * 1000 }
    counters.set(key, entry)
    return Promise.resolve(entry.count)
  }) as never)
  vi.mocked(client.del).mockImplementation(((key: string) => {
    counters.delete(key)
    return Promise.resolve(1)
  }) as never)
}

describe('guardPasswordChangeAttempt', () => {
  beforeEach(() => installCounters(redis))

  it('allows five attempts for an account, and refuses the sixth', async () => {
    const limited: boolean[] = []
    for (let i = 0; i < 6; i++) limited.push((await guardPasswordChangeAttempt(42)).limited)

    expect(limited).toEqual([false, false, false, false, false, true])
  })

  it('keeps its budget apart from the two-factor budget of the same account', async () => {
    for (let i = 0; i < 6; i++) await guardPasswordChangeAttempt(42)

    expect(await guardTwoFactorAttempt(42)).toEqual({ limited: false })
  })

  it('fails closed (blocks) when Redis is unavailable', async () => {
    vi.mocked(redis.eval).mockRejectedValueOnce(new Error('redis down'))

    expect(await guardPasswordChangeAttempt(42)).toEqual({ limited: true, reason: 'unavailable' })
  })
})

describe('releasePasswordChangeAttempts', () => {
  beforeEach(() => installCounters(redis))

  it('gives the budget back once the password has been changed', async () => {
    for (let i = 0; i < 6; i++) await guardPasswordChangeAttempt(42)
    expect((await guardPasswordChangeAttempt(42)).limited).toBe(true)

    await releasePasswordChangeAttempts(42)

    expect(await guardPasswordChangeAttempt(42)).toEqual({ limited: false })
  })

  it('does not throw when Redis is unavailable', async () => {
    vi.mocked(redis.del).mockRejectedValueOnce(new Error('redis down'))

    await expect(releasePasswordChangeAttempts(42)).resolves.toBeUndefined()
  })
})

describe('limits set in the environment', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  // Loads the limiter afresh with the variable set, and counts how many of `attempts` two-factor attempts pass.
  async function allowedTwoFactorAttempts(value: string, attempts: number): Promise<number> {
    vi.stubEnv('TWO_FACTOR_RATE_LIMIT_MAX', value)
    vi.resetModules()
    const limiter = await import('./rate-limit.server')
    const { redisRateLimit: client } = await import('~/shared/infra/redis.server')
    installCounters(client)

    let allowed = 0
    for (let i = 0; i < attempts; i++) if (!(await limiter.guardTwoFactorAttempt(42)).limited) allowed++
    return allowed
  }

  it('takes a positive whole number as the limit', async () => {
    expect(await allowedTwoFactorAttempts('2', 5)).toBe(2)
  })

  it.each(['-3', '2.5', 'Infinity', '1e3', 'abc', '', '0'])(
    'falls back to the default of five for %j, which is not a positive whole number',
    async value => {
      expect(await allowedTwoFactorAttempts(value, 8)).toBe(5)
    },
  )
})

describe('guardRegistration', () => {
  beforeEach(() => installCounters(redis))

  it('allows ten registrations a day from one client, then refuses until the next day', async () => {
    const limited: boolean[] = []
    for (let i = 0; i < 11; i++) limited.push((await guardRegistration('203.0.113.7')).limited)

    expect(limited).toEqual([...Array(10).fill(false), true])
    expect(await guardRegistration('198.51.100.9')).toEqual({ limited: false })

    advanceMinutes(24 * 60 - 1)
    expect((await guardRegistration('203.0.113.7')).limited).toBe(true)
    advanceMinutes(1)
    expect(await guardRegistration('203.0.113.7')).toEqual({ limited: false })
  })

  it('counts an IPv6 client by its /64, however the address is written', async () => {
    for (let i = 0; i < 10; i++) await guardRegistration(`2001:db8:0:7::${i + 1}`)

    expect((await guardRegistration('2001:0DB8:0000:0007:a:b:c:d')).limited).toBe(true)
    expect(await guardRegistration('2001:db8:0:8::1')).toEqual({ limited: false })
  })

  it('fails closed and says the service is unavailable when Redis is down', async () => {
    vi.mocked(redis.eval).mockRejectedValueOnce(new Error('redis down'))

    expect(await guardRegistration('203.0.113.7')).toEqual({ limited: true, reason: 'unavailable' })
  })

  it('takes its limit from the environment', async () => {
    vi.stubEnv('REGISTER_RATE_LIMIT_IP_MAX', '2')
    vi.resetModules()
    const limiter = await import('./rate-limit.server')
    const { redisRateLimit: client } = await import('~/shared/infra/redis.server')
    installCounters(client)

    const limited: boolean[] = []
    for (let i = 0; i < 3; i++) limited.push((await limiter.guardRegistration('203.0.113.7')).limited)
    vi.unstubAllEnvs()
    vi.resetModules()

    expect(limited).toEqual([false, false, true])
  })
})

describe('guardVerificationEmail', () => {
  beforeEach(() => installCounters(redis))

  it('allows twenty links a day to one address, whatever its case', async () => {
    for (let i = 0; i < 20; i++) expect(await guardVerificationEmail('admin@example.com')).toEqual({ limited: false })

    expect(await guardVerificationEmail('Admin@Example.com')).toEqual({ limited: true, reason: 'rate-limited' })
    expect(await guardVerificationEmail('other@example.com')).toEqual({ limited: false })
  })

  it('fails closed and says the service is unavailable when Redis is down', async () => {
    vi.mocked(redis.eval).mockRejectedValueOnce(new Error('redis down'))

    expect(await guardVerificationEmail('admin@example.com')).toEqual({ limited: true, reason: 'unavailable' })
  })
})

describe('guardPasswordResetRequest', () => {
  beforeEach(() => installCounters(redis))

  async function allowed(email: string, ip: string) {
    return !(await guardPasswordResetRequest(email, ip)).limited
  }

  it('allows three requests for one address in 15 minutes, then limits it as rate-limited', async () => {
    for (let i = 0; i < 3; i++) expect(await allowed('Victim@Example.com', '203.0.113.7')).toBe(true)

    expect(await guardPasswordResetRequest('victim@example.com', '203.0.113.7')).toEqual({
      limited: true,
      reason: 'rate-limited',
    })
  })

  it('counts an address the same whatever its case', async () => {
    for (let i = 0; i < 3; i++) await guardPasswordResetRequest('victim@example.com', '203.0.113.7')

    expect(await allowed('VICTIM@example.com', '203.0.113.8')).toBe(false)
  })

  it('allows the address again once the 15-minute window has passed', async () => {
    for (let i = 0; i < 3; i++) await guardPasswordResetRequest('victim@example.com', '203.0.113.7')
    advanceMinutes(16)

    // Requests 4 and 5 of the day: the daily cap must not bite this early.
    expect(await allowed('victim@example.com', '198.51.100.9')).toBe(true)
    expect(await allowed('victim@example.com', '198.51.100.9')).toBe(true)
  })

  it('caps one address at twenty requests a day, then frees it the next day', async () => {
    const results: Array<{ limited: boolean; reason?: string }> = []
    for (let window = 0; window < 8; window++) {
      for (let i = 0; i < 3; i++)
        results.push(await guardPasswordResetRequest('victim@example.com', `192.0.2.${window}`))
      advanceMinutes(16)
    }

    expect(results.slice(0, 20).every(result => !result.limited)).toBe(true)
    // The 21st request of the day is refused by the daily cap, not the 15-minute one (its window still has room).
    expect(results[20]).toEqual({ limited: true, reason: 'rate-limited' })

    advanceMinutes(24 * 60)
    expect(await guardPasswordResetRequest('victim@example.com', '192.0.2.200')).toEqual({ limited: false })
  })

  it('caps one client at ten requests in 15 minutes, whatever the addresses', async () => {
    const results: Array<{ limited: boolean; reason?: string }> = []
    for (let i = 0; i < 11; i++) results.push(await guardPasswordResetRequest(`person${i}@example.com`, '203.0.113.7'))

    expect(results.slice(0, 10).every(result => !result.limited)).toBe(true)
    expect(results[10]).toEqual({ limited: true, reason: 'rate-limited' })
    expect(await guardPasswordResetRequest('someone@example.com', '198.51.100.9')).toEqual({ limited: false })
  })

  it('fails closed and says the service is unavailable when Redis is down', async () => {
    vi.mocked(redis.eval).mockRejectedValue(new Error('connection refused'))

    expect(await guardPasswordResetRequest('victim@example.com', '203.0.113.7')).toEqual({
      limited: true,
      reason: 'unavailable',
    })
  })
})
