import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./totp.server', () => ({
  matchTotpStep: vi.fn(),
}))

vi.mock('./totp-encryption.server', () => ({
  decryptSecret: vi.fn(),
}))

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { userAccount: { findFirst: vi.fn(), updateMany: vi.fn() } },
}))

vi.mock('~/shared/infra/logger.server', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}))

const { confirmTwoFactorEnrollment } = await import('./confirm-two-factor-enrollment.server')
const { verifyTwoFactorChallenge } = await import('./verify-two-factor-challenge.server')
const { matchTotpStep } = await import('./totp.server')
const { decryptSecret } = await import('./totp-encryption.server')
const { unscopedDb } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(decryptSecret).mockReturnValue('THESECRET')
})

function fakeDb(account: unknown) {
  return {
    userAccount: {
      findFirst: vi.fn().mockResolvedValue(account),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  }
}

type Row = {
  active: boolean
  twoFactorSecret: string | null
  twoFactorEnabledAt: Date | null
  twoFactorLastStep: number | null
  sessionEpoch: number
}

// One in-memory account row, shared by the enrolment and the login challenge: the conditional update honours the
// whole `OR` of the step rule, and an increment moves the epoch.
function rowDb(row: Row) {
  const fields = row as unknown as Record<string, unknown>
  const matches = (where: Record<string, unknown>) => {
    const clauses = (where.OR as Record<string, unknown>[] | undefined) ?? [where]
    return clauses.some(clause =>
      Object.entries(clause).every(([key, condition]) => {
        const value = fields[key]
        if (condition === null) return value === null
        if (typeof condition === 'object' && condition !== null && 'lt' in condition) {
          return typeof value === 'number' && value < (condition.lt as number)
        }
        return value === condition
      }),
    )
  }
  const apply = (data: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(data)) {
      if (typeof value === 'object' && value !== null && 'increment' in value) {
        fields[key] = (fields[key] as number) + (value.increment as number)
      } else {
        fields[key] = value
      }
    }
  }
  return {
    userAccount: {
      findFirst: vi.fn(() => Promise.resolve({ ...row })),
      update: vi.fn(({ data }: { data: Record<string, unknown> }) => {
        apply(data)
        return Promise.resolve(row)
      }),
      updateMany: vi.fn(({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if (!matches({ id: 7, ...where })) return Promise.resolve({ count: 0 })
        apply(data)
        return Promise.resolve({ count: 1 })
      }),
    },
  }
}

describe('confirmTwoFactorEnrollment', () => {
  it('confirms enrollment and returns true for a valid code', async () => {
    const db = fakeDb({ twoFactorSecret: 'enc(THESECRET)' })
    vi.mocked(matchTotpStep).mockReturnValue(100)

    expect(await confirmTwoFactorEnrollment(db as never, 7, '123456')).toBe(true)
    expect(db.userAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7 },
        data: expect.objectContaining({ twoFactorEnabledAt: expect.any(Date) }),
      }),
    )
  })

  it('returns false for an invalid code and does not confirm', async () => {
    const db = fakeDb({ twoFactorSecret: 'enc(THESECRET)' })
    vi.mocked(matchTotpStep).mockReturnValue(null)

    expect(await confirmTwoFactorEnrollment(db as never, 7, '000000')).toBe(false)
    expect(db.userAccount.update).not.toHaveBeenCalled()
  })

  it('returns false when there is no pending secret to confirm', async () => {
    const db = fakeDb({ twoFactorSecret: null })

    expect(await confirmTwoFactorEnrollment(db as never, 7, '123456')).toBe(false)
    expect(matchTotpStep).not.toHaveBeenCalled()
  })

  it('returns false when the account does not exist', async () => {
    const db = fakeDb(null)

    expect(await confirmTwoFactorEnrollment(db as never, 999, '123456')).toBe(false)
  })
})

describe('confirmTwoFactorEnrollment spends the step it confirms with', () => {
  it('a code confirms at its step, and the same code cannot then pass the login challenge', async () => {
    const row: Row = {
      active: true,
      twoFactorSecret: 'enc(THESECRET)',
      twoFactorEnabledAt: null,
      twoFactorLastStep: null,
      sessionEpoch: 3,
    }
    const db = rowDb(row)
    // The login challenge reads the same row through the unscoped client.
    Object.assign(unscopedDb.userAccount, db.userAccount)
    vi.mocked(matchTotpStep).mockReturnValue(100)

    expect(await confirmTwoFactorEnrollment(db as never, 7, '123456')).toBe(true)
    expect(row.twoFactorEnabledAt).toBeInstanceOf(Date)
    expect(row.sessionEpoch).toBe(4)
    expect(row.twoFactorLastStep).toBe(100)

    expect(await verifyTwoFactorChallenge(7, '123456')).toBe(false)
  })

  it('confirms nothing when the step is already spent', async () => {
    const row: Row = {
      active: true,
      twoFactorSecret: 'enc(THESECRET)',
      twoFactorEnabledAt: null,
      twoFactorLastStep: 100,
      sessionEpoch: 3,
    }
    const db = rowDb(row)
    vi.mocked(matchTotpStep).mockReturnValue(100)

    expect(await confirmTwoFactorEnrollment(db as never, 7, '123456')).toBe(false)
    expect(row.twoFactorEnabledAt).toBeNull()
    expect(row.sessionEpoch).toBe(3)
  })
})
