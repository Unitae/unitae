import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    userAccount: { findFirst: vi.fn(), updateMany: vi.fn() },
  },
}))

vi.mock('./totp.server', () => ({
  matchTotpStep: vi.fn(),
}))

vi.mock('./totp-encryption.server', () => ({
  decryptSecret: vi.fn(),
}))

vi.mock('~/shared/infra/logger.server', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}))

const { verifyTwoFactorChallenge } = await import('./verify-two-factor-challenge.server')
const { unscopedDb } = await import('~/shared/infra/db.server')
const { matchTotpStep } = await import('./totp.server')
const { decryptSecret } = await import('./totp-encryption.server')
const logger = (await import('~/shared/infra/logger.server')).default

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(decryptSecret).mockReturnValue('THESECRET')
  vi.mocked(unscopedDb.userAccount.updateMany).mockResolvedValue({ count: 1 } as never)
})

const enrolledActiveAccount = {
  twoFactorSecret: 'enc(THESECRET)',
  twoFactorEnabledAt: new Date(),
  active: true,
}

describe('verifyTwoFactorChallenge', () => {
  it('returns true for a valid code on an enrolled, active account', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(enrolledActiveAccount as never)
    vi.mocked(matchTotpStep).mockReturnValue(100)

    expect(await verifyTwoFactorChallenge(7, '123456')).toBe(true)
  })

  it('returns false for an invalid code', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(enrolledActiveAccount as never)
    vi.mocked(matchTotpStep).mockReturnValue(null)

    expect(await verifyTwoFactorChallenge(7, '000000')).toBe(false)
  })

  it('returns false when the account is not enrolled (enabledAt null)', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      twoFactorSecret: 'enc(THESECRET)',
      twoFactorEnabledAt: null,
      active: true,
    } as never)

    expect(await verifyTwoFactorChallenge(7, '123456')).toBe(false)
    expect(matchTotpStep).not.toHaveBeenCalled()
  })

  it('returns false when the account has been deactivated', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({ ...enrolledActiveAccount, active: false } as never)

    expect(await verifyTwoFactorChallenge(7, '123456')).toBe(false)
    expect(matchTotpStep).not.toHaveBeenCalled()
  })

  it('returns false when the account does not exist', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(null as never)

    expect(await verifyTwoFactorChallenge(999, '123456')).toBe(false)
  })

  it('returns false (not throw) when the stored secret cannot be decrypted', async () => {
    // A seed encrypted under a rotated-out UNITAE_SESSION_SECRET (or a corrupted column) makes
    // decryptSecret throw. The login action must not 500 — fail the challenge cleanly.
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(enrolledActiveAccount as never)
    vi.mocked(decryptSecret).mockImplementation(() => {
      throw new Error('Unsupported state or unable to authenticate data')
    })

    await expect(verifyTwoFactorChallenge(7, '123456')).resolves.toBe(false)
    expect(matchTotpStep).not.toHaveBeenCalled()
  })
})

describe('a code is accepted once per time step', () => {
  // An in-memory account row, as the conditional update sees it: the last step accepted for it. The update honours
  // the whole `OR` of its condition (no step yet, or an earlier one), so dropping either branch changes the outcome.
  let lastStep: number | null
  beforeEach(() => {
    lastStep = null
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(enrolledActiveAccount as never)
    vi.mocked(unscopedDb.userAccount.updateMany).mockImplementation((({
      where,
      data,
    }: {
      where: { OR: Array<{ twoFactorLastStep: null } | { twoFactorLastStep: { lt: number } }> }
      data: { twoFactorLastStep: number }
    }) => {
      const allowed = where.OR.some(clause => {
        const condition = clause.twoFactorLastStep
        if (condition === null) return lastStep === null
        return lastStep !== null && lastStep < condition.lt
      })
      if (!allowed) return Promise.resolve({ count: 0 })
      lastStep = data.twoFactorLastStep
      return Promise.resolve({ count: 1 })
    }) as never)
  })

  it('refuses the same code again within its window, and a code of an earlier step', async () => {
    vi.mocked(matchTotpStep).mockReturnValue(100)
    expect(await verifyTwoFactorChallenge(42, '123456')).toBe(true)
    expect(await verifyTwoFactorChallenge(42, '123456')).toBe(false)

    vi.mocked(matchTotpStep).mockReturnValue(99)
    expect(await verifyTwoFactorChallenge(42, '654321')).toBe(false)
  })

  it('accepts the next step’s code', async () => {
    vi.mocked(matchTotpStep).mockReturnValue(100)
    await verifyTwoFactorChallenge(42, '123456')

    vi.mocked(matchTotpStep).mockReturnValue(101)
    expect(await verifyTwoFactorChallenge(42, '777777')).toBe(true)
  })

  it('accepts the first code of an account that has accepted none (no step yet)', async () => {
    vi.mocked(matchTotpStep).mockReturnValue(5)

    expect(await verifyTwoFactorChallenge(42, '123456')).toBe(true)
  })

  it('logs a refused replay, with the step and the account but not the code', async () => {
    vi.mocked(matchTotpStep).mockReturnValue(100)
    await verifyTwoFactorChallenge(42, '123456')
    await verifyTwoFactorChallenge(42, '123456')

    expect(logger.warn).toHaveBeenCalledWith('TOTP step already used', { userId: 42, step: 100 })
    expect(logger.warn).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ code: '123456' }))
  })
})
