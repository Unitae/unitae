import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    emailVerificationToken: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      deleteMany: vi.fn(),
      delete: vi.fn(),
    },
    userAccount: { update: vi.fn(), findUnique: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  },
}))

vi.mock('node:crypto', async () => {
  const actual = await vi.importActual<typeof import('node:crypto')>('node:crypto')
  return {
    ...actual,
    default: {
      ...actual,
      randomBytes: vi.fn(() => ({
        toString: vi.fn(() => 'mock-token-base64url'),
      })),
    },
  }
})

const {
  createEmailVerificationToken,
  verifyEmailVerificationToken,
  consumeEmailVerificationToken,
  getLatestVerificationToken,
  isEmailVerified,
} = await import('./email-verification.server')

const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.$transaction).mockImplementation((run: unknown) => (run as (tx: typeof db) => Promise<unknown>)(db))
})

describe('createEmailVerificationToken', () => {
  it('supprime les anciens tokens et crée un nouveau', async () => {
    vi.mocked(db.emailVerificationToken.create).mockResolvedValue({
      id: 1,
      token: 'mock-token-base64url',
      userId: 42,
      expiresAt: new Date(),
      createdAt: new Date(),
    } as never)

    const token = await createEmailVerificationToken(42)

    expect(token).toBe('mock-token-base64url')
    expect(db.emailVerificationToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 42 } })
    expect(db.emailVerificationToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ token: sha256('mock-token-base64url'), userId: 42 }),
    })

    const storedToken = vi.mocked(db.emailVerificationToken.create).mock.calls[0][0].data.token
    expect(storedToken).not.toBe(token)
    expect(storedToken).toHaveLength(64)
  })
})

describe('verifyEmailVerificationToken', () => {
  it("retourne l'utilisateur pour un token valide et non expiré", async () => {
    const futureDate = new Date()
    futureDate.setHours(futureDate.getHours() + 1)
    const fakeUser = { id: 42, email: 'test@example.com' }

    vi.mocked(db.emailVerificationToken.findUnique).mockResolvedValue({
      id: 1,
      token: 'valid-token',
      userId: 42,
      expiresAt: futureDate,
      createdAt: new Date(),
      user: fakeUser,
    } as never)

    const result = await verifyEmailVerificationToken('valid-token')
    expect(result).toEqual(fakeUser)
    expect(db.emailVerificationToken.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { token: sha256('valid-token') } }),
    )
  })

  it('retourne null pour un token inexistant', async () => {
    vi.mocked(db.emailVerificationToken.findUnique).mockResolvedValue(null as never)

    const result = await verifyEmailVerificationToken('nonexistent-token')
    expect(result).toBeNull()
    expect(db.emailVerificationToken.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { token: sha256('nonexistent-token') } }),
    )
  })

  it('retourne null et supprime un token expiré', async () => {
    const pastDate = new Date()
    pastDate.setHours(pastDate.getHours() - 1)

    vi.mocked(db.emailVerificationToken.findUnique).mockResolvedValue({
      id: 1,
      token: 'expired-token',
      userId: 42,
      expiresAt: pastDate,
      createdAt: new Date(),
      userAccount: { id: 42 },
    } as never)

    const result = await verifyEmailVerificationToken('expired-token')
    expect(result).toBeNull()
    expect(db.emailVerificationToken.delete).toHaveBeenCalledWith({ where: { id: 1 } })
  })
})

describe('consumeEmailVerificationToken', () => {
  it('marks the address as verified, and keeps the token until it expires', async () => {
    vi.mocked(db.emailVerificationToken.findUnique).mockResolvedValue({ userId: 42 } as never)
    vi.mocked(db.emailVerificationToken.findFirst).mockResolvedValue({ userId: 42 } as never)

    expect(await consumeEmailVerificationToken('valid-token')).toBe(true)

    expect(db.userAccount.update).toHaveBeenCalledWith({
      where: { id: 42 },
      data: { emailVerifiedAt: expect.any(Date) },
    })
    expect(db.emailVerificationToken.deleteMany).not.toHaveBeenCalled()
  })

  // Read before the lock, the link could be one a revocation is deleting (the integration test holds one open).
  it('reads the link again once the account is locked', async () => {
    vi.mocked(db.emailVerificationToken.findUnique).mockResolvedValue({ userId: 42 } as never)
    vi.mocked(db.emailVerificationToken.findFirst).mockResolvedValue(null as never)

    expect(await consumeEmailVerificationToken('valid-token')).toBe(false)

    const [locked] = vi.mocked(db.$queryRaw).mock.invocationCallOrder
    const [read] = vi.mocked(db.emailVerificationToken.findFirst).mock.invocationCallOrder
    expect(locked).toBeLessThan(read as number)
    expect(db.userAccount.update).not.toHaveBeenCalled()
  })

  it('only accepts an unexpired token of an active, unverified account', async () => {
    vi.mocked(db.emailVerificationToken.findFirst).mockResolvedValue(null as never)
    vi.mocked(db.emailVerificationToken.findUnique).mockResolvedValue({ userId: 42 } as never)

    expect(await consumeEmailVerificationToken('refused-token')).toBe(false)

    expect(db.emailVerificationToken.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          token: sha256('refused-token'),
          expiresAt: { gt: expect.any(Date) },
          user: { active: true, emailVerifiedAt: null },
        },
      }),
    )
    expect(db.userAccount.update).not.toHaveBeenCalled()
  })
})

describe('getLatestVerificationToken', () => {
  it('retourne le token le plus récent pour un utilisateur', async () => {
    const fakeToken = { id: 1, token: 'latest', userId: 42, createdAt: new Date() }
    vi.mocked(db.emailVerificationToken.findFirst).mockResolvedValue(fakeToken as never)

    const result = await getLatestVerificationToken(42)
    expect(result).toEqual(fakeToken)
    expect(db.emailVerificationToken.findFirst).toHaveBeenCalledWith({
      where: { userId: 42 },
      orderBy: { createdAt: 'desc' },
    })
  })
})

describe('isEmailVerified', () => {
  it('answers whether the address of the account is verified', async () => {
    vi.mocked(db.userAccount.findUnique).mockResolvedValueOnce({ emailVerifiedAt: new Date() } as never)
    expect(await isEmailVerified(42)).toBe(true)

    vi.mocked(db.userAccount.findUnique).mockResolvedValueOnce({ emailVerifiedAt: null } as never)
    expect(await isEmailVerified(42)).toBe(false)

    vi.mocked(db.userAccount.findUnique).mockResolvedValueOnce(null)
    expect(await isEmailVerified(42)).toBe(false)
  })
})
