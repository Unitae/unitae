import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    userAccount: { findFirst: vi.fn() },
  },
}))

vi.mock('./rate-limit.server', () => ({
  guardPasswordResetRequest: vi.fn(),
}))

vi.mock('./invalidate-account-password.server', () => ({
  createPasswordResetToken: vi.fn(),
}))

vi.mock('./send-reset-account-password-email.server', () => ({
  sendResetAccountPasswordEmail: vi.fn(),
}))

vi.mock('~/shared/domain/congregation.server', () => ({
  resolveCongregation: vi.fn(),
}))

vi.mock('~/shared/domain/audit.server', () => ({
  audit: vi.fn(),
  AuditAction: { PasswordResetRequested: 'password.reset.requested' },
}))

vi.mock('~/features/authentication/emails/reset-password', () => ({
  default: () => null,
}))

vi.mock('~/shared/infra/logger.server', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

const { requestPasswordReset } = await import('./request-password-reset.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')
const { guardPasswordResetRequest } = await import('./rate-limit.server')
const { createPasswordResetToken } = await import('./invalidate-account-password.server')
const { sendResetAccountPasswordEmail } = await import('./send-reset-account-password-email.server')
const { resolveCongregation } = await import('~/shared/domain/congregation.server')
const { audit } = await import('~/shared/domain/audit.server')
const logger = (await import('~/shared/infra/logger.server')).default

beforeEach(() => {
  vi.resetAllMocks()
})

// Lets the work started after the answer run to its end: every mock here settles within one macrotask.
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))

const fakeUser = {
  id: 42,
  email: 'test@example.com',
  congregationId: 7,
  firstname: 'Alice',
  member: { firstname: null },
}

const fakeCongregation = { baseUrl: 'https://cong.test', displayName: 'Ma Congrégation' }

describe('requestPasswordReset', () => {
  it('enregistre la tentative de rate-limit même pour un email inconnu', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(null as never)

    const result = await requestPasswordReset('inconnu@example.com', '203.0.113.7')

    // La tentative DOIT être comptée même sans compte, sinon la présence/absence
    // de rate-limiting devient un oracle d'énumération.
    expect(guardPasswordResetRequest).toHaveBeenCalledWith('inconnu@example.com', '203.0.113.7')
    // Aucun travail spécifique à un compte réel ne doit avoir lieu.
    await settle()
    expect(createPasswordResetToken).not.toHaveBeenCalled()
    expect(sendResetAccountPasswordEmail).not.toHaveBeenCalled()
    expect(result).toEqual({ status: 'processed' })
  })

  it('ne cherche pas le compte quand le rate-limit est atteint', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: true, reason: 'rate-limited' })

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')

    expect(db.userAccount.findFirst).not.toHaveBeenCalled()
    expect(result).toEqual({ status: 'rate-limited' })
  })

  // An outage is reported as such (before any lookup, so it reveals nothing about the address),
  // instead of pretending an email went out.
  it('reports the service as unavailable when the limiter cannot be reached', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: true, reason: 'unavailable' })

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')

    expect(result).toEqual({ status: 'unavailable' })
    expect(db.userAccount.findFirst).not.toHaveBeenCalled()
  })

  it('normalise l’email en minuscules pour le rate-limit et la recherche', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(null as never)

    await requestPasswordReset('INCONNU@EXAMPLE.COM', '203.0.113.7')

    expect(guardPasswordResetRequest).toHaveBeenCalledWith('inconnu@example.com', '203.0.113.7')
    expect(db.userAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ email: 'inconnu@example.com' }) }),
    )
  })

  it('crée un token, envoie l’email et audite pour un utilisateur réel', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(fakeUser as never)
    vi.mocked(createPasswordResetToken).mockResolvedValue('reset-token')
    vi.mocked(resolveCongregation).mockResolvedValue(fakeCongregation as never)
    vi.mocked(sendResetAccountPasswordEmail).mockResolvedValue(true)

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')
    await settle()

    // A self-service request keeps any link the user is already waiting for.
    expect(createPasswordResetToken).toHaveBeenCalledWith(42, undefined, { keepPending: true })
    expect(sendResetAccountPasswordEmail).toHaveBeenCalledWith(42, expect.anything())
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'password.reset.requested', congregationId: 7, actorId: 42, entityId: 42 }),
    )
    expect(result).toEqual({ status: 'processed' })
  })

  it('answers without waiting for the mail server, as for an unknown address', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(fakeUser as never)
    vi.mocked(createPasswordResetToken).mockResolvedValue('reset-token')
    vi.mocked(resolveCongregation).mockResolvedValue(fakeCongregation as never)
    // A mail server that never answers must not hold the response: its timing would reveal the account.
    vi.mocked(sendResetAccountPasswordEmail).mockReturnValue(new Promise<boolean>(() => {}))

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')

    expect(result).toEqual({ status: 'processed' })
  })

  it('does not let a send that fails before its own try become an unhandled rejection, and logs it', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(fakeUser as never)
    vi.mocked(createPasswordResetToken).mockResolvedValue('reset-token')
    vi.mocked(resolveCongregation).mockResolvedValue(fakeCongregation as never)
    // The sender's own lookup fails, before its try: nothing else would report it.
    const lookupError = new Error('lookup failed')
    vi.mocked(sendResetAccountPasswordEmail).mockRejectedValue(lookupError)

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')
    // Let the rejected promise settle: an unhandled rejection fails the run.
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(result).toEqual({ status: 'processed' })
    expect(logger.error).toHaveBeenCalledWith('Password reset e-mail failed before sending', {
      userId: 42,
      error: lookupError,
    })
  })
})

describe('requestPasswordReset answers before the account lookup', () => {
  it('answers while the account lookup is still pending', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    // A lookup that never returns must not hold the answer: its timing would reveal whether the address exists.
    vi.mocked(db.userAccount.findFirst).mockReturnValue(new Promise(() => {}) as never)

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')

    expect(result).toEqual({ status: 'processed' })
  })

  it('still creates the token and sends the e-mail for a known address, once the answer is out', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(fakeUser as never)
    vi.mocked(createPasswordResetToken).mockResolvedValue('reset-token')
    vi.mocked(resolveCongregation).mockResolvedValue(fakeCongregation as never)
    vi.mocked(sendResetAccountPasswordEmail).mockResolvedValue(true)

    await requestPasswordReset('test@example.com', '203.0.113.7')
    await settle()

    expect(createPasswordResetToken).toHaveBeenCalledWith(42, undefined, { keepPending: true })
    expect(sendResetAccountPasswordEmail).toHaveBeenCalledWith(42, expect.anything())
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ actorId: 42, entityId: 42 }))
  })

  it('logs a failure of the lookup after the answer, and raises nothing', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    const lookupError = new Error('database unreachable')
    vi.mocked(db.userAccount.findFirst).mockRejectedValue(lookupError)

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')
    await settle()

    expect(result).toEqual({ status: 'processed' })
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ error: lookupError }))
  })

  it('logs a failure of the token write after the answer, and raises nothing', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(fakeUser as never)
    const tokenError = new Error('token write failed')
    vi.mocked(createPasswordResetToken).mockRejectedValue(tokenError)

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')
    await settle()

    expect(result).toEqual({ status: 'processed' })
    expect(sendResetAccountPasswordEmail).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ error: tokenError }))
  })
})
