import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./totp.server', () => ({
  generateTotpSecret: vi.fn(),
  buildOtpAuthUri: vi.fn(),
}))

vi.mock('./totp-encryption.server', () => ({
  encryptSecret: vi.fn(),
}))

const { startTwoFactorEnrollment } = await import('./start-two-factor-enrollment.server')
const { generateTotpSecret, buildOtpAuthUri } = await import('./totp.server')
const { encryptSecret } = await import('./totp-encryption.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(generateTotpSecret).mockReturnValue('THESECRET')
  vi.mocked(buildOtpAuthUri).mockReturnValue('otpauth://totp/Unitae:a@b.com?secret=THESECRET')
  vi.mocked(encryptSecret).mockImplementation(plain => `enc(${plain})`)
})

describe('startTwoFactorEnrollment', () => {
  function fakeDb(account: { twoFactorEnabledAt: Date | null }) {
    return {
      userAccount: {
        findFirst: vi.fn().mockResolvedValue(account),
        update: vi.fn().mockResolvedValue({}),
      },
    }
  }

  it('returns the plaintext secret and provisioning URI for display', async () => {
    const db = fakeDb({ twoFactorEnabledAt: null })

    const result = await startTwoFactorEnrollment(db as never, 7, 'a@b.com')

    expect(result).toEqual({
      secret: 'THESECRET',
      otpauthUri: 'otpauth://totp/Unitae:a@b.com?secret=THESECRET',
      disarmed: false,
    })
  })

  it('stores the ENCRYPTED secret as a pending enrollment, forgetting the spent step', async () => {
    const db = fakeDb({ twoFactorEnabledAt: null })

    await startTwoFactorEnrollment(db as never, 7, 'a@b.com')

    expect(db.userAccount.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { twoFactorSecret: 'enc(THESECRET)', twoFactorEnabledAt: null, twoFactorLastStep: null },
    })
  })

  it('restarting an enabled account disarms it and reports so, the epoch bump ending its other sessions', async () => {
    const db = fakeDb({ twoFactorEnabledAt: new Date() })

    const result = await startTwoFactorEnrollment(db as never, 7, 'a@b.com')

    expect(result.disarmed).toBe(true)
    expect(db.userAccount.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: {
        twoFactorSecret: 'enc(THESECRET)',
        twoFactorEnabledAt: null,
        twoFactorLastStep: null,
        sessionEpoch: { increment: 1 },
      },
    })
  })
})
