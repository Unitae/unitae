import { isIPv6 } from 'node:net'
import logger from '~/shared/infra/logger.server'
import { redisRateLimit as redis } from '~/shared/infra/redis.server'

const WINDOW_SECONDS = 15 * 60 // 15 minutes
const DAY_SECONDS = 24 * 60 * 60

// Password-reset requests send an email to the address typed in, so they are capped per client (so
// one client cannot spray many addresses) and per address: 3 per 15 minutes is the flood guard, and
// a daily cap of 20 bounds what one inbox can receive. Worst case: anyone can spend an address's
// 20 daily requests, holding back its self-service reset until the window ends (at most 24 hours);
// an admin can still send a link from the user settings.
const PASSWORD_RESET_EMAIL_WINDOW_MAX = 3
const PASSWORD_RESET_EMAIL_DAY_MAX = 20
const PASSWORD_RESET_IP_WINDOW_MAX = 10

/**
 * A limit read from the environment: a safe positive whole number, otherwise the default. A negative, fractional,
 * infinite, exponent or non-numeric value falls back, so a typo can neither switch a limit off nor lock everyone out.
 */
const WHOLE_NUMBER_PATTERN = /^\d+$/

function limitFromEnv(value: string | undefined, fallback: number): number {
  if (value === undefined || !WHOLE_NUMBER_PATTERN.test(value)) return fallback
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

// Login limits are keyed on the client IP and on a global counter — never on the
// target email, so no one can lock a specific victim out by burning their budget.
// Both default generously for a congregation-sized deployment; an instance serving many
// congregations can raise them via env.
const LOGIN_IP_MAX = limitFromEnv(process.env.LOGIN_RATE_LIMIT_IP_MAX, 10)
const LOGIN_GLOBAL_MAX = limitFromEnv(process.env.LOGIN_RATE_LIMIT_GLOBAL_MAX, 100)

// The TOTP challenge is keyed on the pending account, not the IP: it only runs
// after the correct password, so a per-user cap throttles code brute-forcing
// without the victim-lockout problem the login limiter avoids (the account is
// already compromised if someone is at this step).
const TWO_FACTOR_MAX = limitFromEnv(process.env.TWO_FACTOR_RATE_LIMIT_MAX, 5)

// Each registration can create a whole congregation, so attempts are counted per client over a day.
const REGISTER_IP_DAY_MAX = limitFromEnv(process.env.REGISTER_RATE_LIMIT_IP_MAX, 10)

// A new account chooses the address its confirmation links go to, so what one inbox can receive is capped.
const VERIFICATION_EMAIL_DAY_MAX = 20

const LOGIN_GLOBAL_KEY = 'login_fail:global'
const loginIpKey = (ip: string | undefined) => `login_fail:ip:${ip ?? 'unknown'}`
const twoFactorKey = (userId: number) => `two_factor_fail:user:${userId}`
// The current-password step of a signed-in password change: a hijacked session must not be able to
// guess the password from inside the app with no limit at all.
const PASSWORD_CHANGE_MAX = limitFromEnv(process.env.PASSWORD_CHANGE_RATE_LIMIT_MAX, 5)
const passwordChangeKey = (userId: number) => `password_change_fail:user:${userId}`

/**
 * Why a guard refused: `rate-limited` when the budget is spent, `unavailable` when the Redis call failed (unreachable
 * or timed out). Callers keep them apart, so an outage is never shown as too many attempts.
 */
export type RateLimitReason = 'rate-limited' | 'unavailable'

/** The answer of an attempt guard: `{ limited: false }` to go on, or the reason it refused. */
export type RateLimitGate = { limited: false } | { limited: true; reason: RateLimitReason }

// Atomic increment-and-check: INCR the counter and, on the first hit of a new
// window, set its TTL — in one round trip so a concurrent burst cannot slip past a
// separate GET/INCR (the TOCTOU the old limiter had). Returns the post-increment
// count. Both scripts are static constants with only KEYS/ARGV parameterized —
// this is `redis.eval` (server-side Lua), not JS eval, and carries no injection risk.
const INCREMENT_SCRIPT = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
  end
  return count
`

// Undo one increment on a successful login so legitimate users don't consume budget.
// Guarded so the counter never goes negative and is cleaned up when it hits zero.
const DECREMENT_SCRIPT = `
  local count = redis.call('DECR', KEYS[1])
  if count <= 0 then
    redis.call('DEL', KEYS[1])
  end
  return count
`

async function incrementAndCount(key: string, ttlSeconds = WINDOW_SECONDS): Promise<number> {
  return Number(await redis.eval(INCREMENT_SCRIPT, 1, key, ttlSeconds))
}

/**
 * Gate a login attempt BEFORE the expensive credential check. Atomically counts the
 * attempt against a per-IP limit and a global limit. Fails CLOSED: if Redis is
 * unreachable we cannot enforce the limit, so we deny rather than silently allow
 * brute forcing during an outage. The outage is reported as `unavailable`, not as a limit.
 */
export async function guardLoginAttempt(ip: string | undefined): Promise<RateLimitGate> {
  try {
    const ipCount = await incrementAndCount(loginIpKey(ip))
    if (ipCount > LOGIN_IP_MAX) {
      logger.warn('Login blocked: per-IP rate limit exceeded', { ip })
      return { limited: true, reason: 'rate-limited' }
    }

    // Short-circuit keeps one IP's contribution to the global counter capped at
    // LOGIN_IP_MAX, so LOGIN_GLOBAL_MAX ≈ the number of distinct abusive IPs.
    const globalCount = await incrementAndCount(LOGIN_GLOBAL_KEY)
    if (globalCount > LOGIN_GLOBAL_MAX) {
      logger.warn('Login blocked: global rate limit exceeded')
      return { limited: true, reason: 'rate-limited' }
    }

    return { limited: false }
  } catch (error) {
    logger.error('Login rate limit check failed, denying request (fail-closed)', { ip, error })
    return { limited: true, reason: 'unavailable' }
  }
}

/** Release the counters incremented by `guardLoginAttempt` after a successful login. */
export async function releaseLoginAttempt(ip: string | undefined): Promise<void> {
  try {
    await redis.eval(DECREMENT_SCRIPT, 1, loginIpKey(ip))
    await redis.eval(DECREMENT_SCRIPT, 1, LOGIN_GLOBAL_KEY)
  } catch (error) {
    logger.warn('Failed to release login rate limit counters', { error })
  }
}

/**
 * Gate a TOTP challenge attempt BEFORE verifying the code. Atomically counts the
 * attempt against a per-account limit. Fails CLOSED like `guardLoginAttempt`.
 */
export async function guardTwoFactorAttempt(userId: number): Promise<RateLimitGate> {
  try {
    const count = await incrementAndCount(twoFactorKey(userId))
    if (count > TWO_FACTOR_MAX) {
      logger.warn('Two-factor challenge blocked: per-account rate limit exceeded', { userId })
      return { limited: true, reason: 'rate-limited' }
    }

    return { limited: false }
  } catch (error) {
    logger.error('Two-factor rate limit check failed, denying request (fail-closed)', { userId, error })
    return { limited: true, reason: 'unavailable' }
  }
}

/**
 * Gate the current-password check of a signed-in password change BEFORE it is verified. Counted per
 * account, like the TOTP challenge. Fails CLOSED like `guardLoginAttempt`.
 */
export async function guardPasswordChangeAttempt(userId: number): Promise<RateLimitGate> {
  try {
    const count = await incrementAndCount(passwordChangeKey(userId))
    if (count > PASSWORD_CHANGE_MAX) {
      logger.warn('Password change blocked: per-account rate limit exceeded', { userId })
      return { limited: true, reason: 'rate-limited' }
    }

    return { limited: false }
  } catch (error) {
    logger.error('Password change rate limit check failed, denying request (fail-closed)', { userId, error })
    return { limited: true, reason: 'unavailable' }
  }
}

/** Reset the current-password counter for an account after a successful password change. */
export async function releasePasswordChangeAttempts(userId: number): Promise<void> {
  try {
    await redis.del(passwordChangeKey(userId))
  } catch (error) {
    logger.warn('Failed to release password change rate limit counter', { error })
  }
}

/** Reset the challenge counter for an account after a successful TOTP verification. */
export async function releaseTwoFactorAttempts(userId: number): Promise<void> {
  try {
    await redis.del(twoFactorKey(userId))
  } catch (error) {
    logger.warn('Failed to release two-factor rate limit counter', { error })
  }
}

/** An IPv6 client holds a whole /64 and can change address within it at will: it is counted by that network. */
function clientNetwork(ip: string): string {
  if (!isIPv6(ip) || ip.includes('.')) return ip
  const [head = '', tail] = ip.toLowerCase().split('::')
  const start = head.split(':').filter(Boolean)
  const end = tail?.split(':').filter(Boolean) ?? []
  const groups = [...start, ...Array(8 - start.length - end.length).fill('0'), ...end]
  return `${groups
    .slice(0, 4)
    .map(group => Number.parseInt(group, 16).toString(16))
    .join(':')}::/64`
}

/**
 * Gate a registration BEFORE the address is looked up, so the limit also bounds how many addresses one client can test
 * for an account. Counted per client and per day. Fails CLOSED like `guardLoginAttempt`.
 */
export async function guardRegistration(ip: string | undefined): Promise<RateLimitGate> {
  if (ip == null) {
    // Every such request shares one per-client bucket, so the proxy setup needs attention.
    logger.error('Registration without a resolved client address; counted under "unknown"')
  }
  try {
    if (
      (await incrementAndCount(`register:day:ip:${ip == null ? 'unknown' : clientNetwork(ip)}`, DAY_SECONDS)) >
      REGISTER_IP_DAY_MAX
    ) {
      logger.warn('Registration blocked: per-client daily limit exceeded', { ip })
      return { limited: true, reason: 'rate-limited' }
    }
    return { limited: false }
  } catch (error) {
    logger.error('Registration rate limit check failed, denying request (fail-closed)', { ip, error })
    return { limited: true, reason: 'unavailable' }
  }
}

/** Gate another confirmation link BEFORE it is sent. Counted per address and per day. Fails CLOSED like the others. */
export async function guardVerificationEmail(email: string): Promise<RateLimitGate> {
  try {
    const count = await incrementAndCount(`verification_email:day:email:${email.toLowerCase()}`, DAY_SECONDS)
    if (count > VERIFICATION_EMAIL_DAY_MAX) {
      logger.warn('Confirmation link blocked: per-address daily limit exceeded')
      return { limited: true, reason: 'rate-limited' }
    }
    return { limited: false }
  } catch (error) {
    logger.error('Confirmation link rate limit check failed, denying request (fail-closed)', { error })
    return { limited: true, reason: 'unavailable' }
  }
}

/**
 * Gate a password-reset request BEFORE looking the address up, so unknown addresses consume the
 * same budget as real ones (otherwise the limit itself would reveal which addresses have an
 * account). Counts the request per client, then per address in a window, then per address per day.
 * Fails CLOSED like `guardLoginAttempt`.
 */
export async function guardPasswordResetRequest(email: string, ip: string | undefined): Promise<RateLimitGate> {
  const address = email.toLowerCase()
  if (ip == null) {
    // Every such request shares one per-client bucket, so the proxy setup needs attention.
    logger.error('Password reset request without a resolved client address; counted under "unknown"')
  }
  try {
    if ((await incrementAndCount(`password_reset:window:ip:${ip ?? 'unknown'}`)) > PASSWORD_RESET_IP_WINDOW_MAX) {
      logger.warn('Password reset blocked: per-client rate limit exceeded', { ip })
      return { limited: true, reason: 'rate-limited' }
    }
    if ((await incrementAndCount(`password_reset:window:email:${address}`)) > PASSWORD_RESET_EMAIL_WINDOW_MAX) {
      logger.warn('Password reset blocked: per-address rate limit exceeded')
      return { limited: true, reason: 'rate-limited' }
    }
    if ((await incrementAndCount(`password_reset:day:email:${address}`, DAY_SECONDS)) > PASSWORD_RESET_EMAIL_DAY_MAX) {
      logger.warn('Password reset blocked: per-address daily limit exceeded')
      return { limited: true, reason: 'rate-limited' }
    }
    return { limited: false }
  } catch (error) {
    logger.error('Password reset rate limit check failed, denying request (fail-closed)', { ip, error })
    return { limited: true, reason: 'unavailable' }
  }
}
