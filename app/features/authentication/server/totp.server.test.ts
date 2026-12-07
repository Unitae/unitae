import { Secret, TOTP } from 'otpauth'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildOtpAuthUri, generateTotpSecret, matchTotpStep } from './totp.server'

const BASE32_PATTERN = /^[A-Z2-7]+$/
const OTPAUTH_PREFIX_PATTERN = /^otpauth:\/\/totp\//
const SECRET = 'JBSWY3DPEHPK3PXP'
const PERIOD_MS = 30_000
// A fixed instant in the middle of a 30 s step.
const NOW_MS = 1_800_000_010_000

function codeAt(base32Secret: string, timestampMs: number): string {
  return new TOTP({ secret: Secret.fromBase32(base32Secret) }).generate({ timestamp: timestampMs })
}

describe('generateTotpSecret', () => {
  it('returns a base32 string', () => {
    const secret = generateTotpSecret()
    expect(secret).toMatch(BASE32_PATTERN)
    expect(secret.length).toBeGreaterThanOrEqual(16)
  })

  it('returns a different secret each call', () => {
    expect(generateTotpSecret()).not.toBe(generateTotpSecret())
  })
})

describe('buildOtpAuthUri', () => {
  it('builds an otpauth URI carrying the issuer and secret', () => {
    const uri = buildOtpAuthUri('alice@example.com', SECRET)

    expect(uri).toMatch(OTPAUTH_PREFIX_PATTERN)
    expect(uri).toContain('issuer=Unitae')
    expect(uri).toContain(`secret=${SECRET}`)
    expect(uri).toContain('alice%40example.com')
  })
})

describe('matchTotpStep', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('returns the step of a current code and of the codes one step before and after it', () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
    const step = Math.floor(NOW_MS / PERIOD_MS)

    expect(matchTotpStep(SECRET, codeAt(SECRET, NOW_MS - PERIOD_MS))).toBe(step - 1)
    expect(matchTotpStep(SECRET, codeAt(SECRET, NOW_MS))).toBe(step)
    expect(matchTotpStep(SECRET, codeAt(SECRET, NOW_MS + PERIOD_MS))).toBe(step + 1)
  })

  it('reads the clock once, so a step boundary between two reads cannot move the step', () => {
    const boundary = Math.floor(NOW_MS / PERIOD_MS) * PERIOD_MS + PERIOD_MS
    const justBefore = boundary - 1
    const justAfter = boundary + 1
    // The code is the one of the step that ends at the boundary; the clock reads just before it first, then just after.
    const code = codeAt(SECRET, justBefore)
    vi.spyOn(Date, 'now').mockReturnValueOnce(justBefore).mockReturnValue(justAfter)

    expect(matchTotpStep(SECRET, code)).toBe(boundary / PERIOD_MS - 1)
  })

  it('returns null for a code of another secret', () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
    expect(matchTotpStep(SECRET, codeAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', NOW_MS))).toBeNull()
  })

  it('returns null for a code outside the drift window', () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
    expect(matchTotpStep(SECRET, codeAt(SECRET, NOW_MS - 2 * PERIOD_MS))).toBeNull()
  })

  it('returns null for a non-numeric code', () => {
    expect(matchTotpStep(SECRET, 'abcdef')).toBeNull()
  })

  it('returns null for an empty code', () => {
    expect(matchTotpStep(SECRET, '')).toBeNull()
  })
})
