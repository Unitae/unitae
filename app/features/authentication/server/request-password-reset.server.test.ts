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

// Races the answer against a short timer, so a request that waits for the work after it fails at once,
// not by the test timeout.
const answerWithin = (answer: Promise<unknown>, ms = 50) =>
  Promise.race([answer, new Promise(resolve => setTimeout(() => resolve('no answer in time'), ms))])

const fakeUser = {
  id: 42,
  email: 'test@example.com',
  congregationId: 7,
  firstname: 'Alice',
  member: { firstname: null },
}

const fakeCongregation = { baseUrl: 'https://cong.test', displayName: 'Ma Congrégation' }

function givenAccountExists() {
  vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
  vi.mocked(db.userAccount.findFirst).mockResolvedValue(fakeUser as never)
  vi.mocked(createPasswordResetToken).mockResolvedValue('reset-token')
  vi.mocked(resolveCongregation).mockResolvedValue(fakeCongregation as never)
  vi.mocked(sendResetAccountPasswordEmail).mockResolvedValue(true)
}

describe('requestPasswordReset', () => {
  it('counts the attempt for an unknown address, answers processed, and creates nothing', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(null as never)

    const result = await requestPasswordReset('unknown@example.com', '203.0.113.7')
    await settle()

    expect(guardPasswordResetRequest).toHaveBeenCalledWith('unknown@example.com', '203.0.113.7')
    expect(createPasswordResetToken).not.toHaveBeenCalled()
    expect(sendResetAccountPasswordEmail).not.toHaveBeenCalled()
    expect(result).toEqual({ status: 'processed' })
  })

  it('does not look the account up when the rate limit is reached', async () => {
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

  it('normalises the address to lowercase for the limiter and the lookup', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(null as never)

    await requestPasswordReset('UNKNOWN@EXAMPLE.COM', '203.0.113.7')
    await settle()

    expect(guardPasswordResetRequest).toHaveBeenCalledWith('unknown@example.com', '203.0.113.7')
    expect(db.userAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ email: 'unknown@example.com' }) }),
    )
  })

  it('creates a token, sends the e-mail and audits the request for a real account', async () => {
    givenAccountExists()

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

  it('answers while the account lookup is still pending', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    // A lookup that never returns must not hold the answer: its timing would reveal whether the address exists.
    vi.mocked(db.userAccount.findFirst).mockReturnValue(new Promise(() => {}) as never)

    const result = await answerWithin(requestPasswordReset('test@example.com', '203.0.113.7'))

    expect(result).toEqual({ status: 'processed' })
  })

  it('answers while the mail server has not replied', async () => {
    givenAccountExists()
    // A mail server that never answers must not hold the response either.
    vi.mocked(sendResetAccountPasswordEmail).mockReturnValue(new Promise<boolean>(() => {}))

    const result = await answerWithin(requestPasswordReset('test@example.com', '203.0.113.7'))

    expect(result).toEqual({ status: 'processed' })
  })

  it('logs a failed lookup after the answer, with the address and the step, and raises nothing', async () => {
    vi.mocked(guardPasswordResetRequest).mockResolvedValue({ limited: false })
    const lookupError = new Error('database unreachable')
    vi.mocked(db.userAccount.findFirst).mockRejectedValue(lookupError)

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')
    await settle()

    expect(result).toEqual({ status: 'processed' })
    expect(logger.error).toHaveBeenCalledWith(
      'Password reset request failed after the answer',
      expect.objectContaining({ email: 'test@example.com', step: 'lookup', error: lookupError }),
    )
  })

  it('logs a failed token write after the answer, and sends nothing', async () => {
    givenAccountExists()
    const tokenError = new Error('token write failed')
    vi.mocked(createPasswordResetToken).mockRejectedValue(tokenError)

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')
    await settle()

    expect(result).toEqual({ status: 'processed' })
    expect(sendResetAccountPasswordEmail).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalledWith(
      'Password reset request failed after the answer',
      expect.objectContaining({ email: 'test@example.com', userId: 42, step: 'token', error: tokenError }),
    )
  })

  it('logs a failed congregation lookup after the answer, and sends nothing', async () => {
    givenAccountExists()
    const congregationError = new Error('congregation unreadable')
    vi.mocked(resolveCongregation).mockRejectedValue(congregationError)

    await requestPasswordReset('test@example.com', '203.0.113.7')
    await settle()

    expect(sendResetAccountPasswordEmail).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalledWith(
      'Password reset request failed after the answer',
      expect.objectContaining({ userId: 42, step: 'congregation', error: congregationError }),
    )
  })

  it('keeps the audit entry when the e-mail cannot be sent, and logs the send step', async () => {
    givenAccountExists()
    // The sender's own lookup fails before its try: nothing else would report it.
    const sendError = new Error('lookup failed')
    vi.mocked(sendResetAccountPasswordEmail).mockRejectedValue(sendError)

    const result = await requestPasswordReset('test@example.com', '203.0.113.7')
    await settle()

    expect(result).toEqual({ status: 'processed' })
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'password.reset.requested', entityId: 42 }))
    expect(logger.error).toHaveBeenCalledWith(
      'Password reset request failed after the answer',
      expect.objectContaining({ userId: 42, step: 'send', error: sendError }),
    )
  })

  it('warns when the sender reports that no e-mail went out, so a token with no mail is never silent', async () => {
    givenAccountExists()
    // The account vanished between the lookups: the sender reports false.
    vi.mocked(sendResetAccountPasswordEmail).mockResolvedValue(false)

    await requestPasswordReset('test@example.com', '203.0.113.7')
    await settle()

    expect(logger.warn).toHaveBeenCalledWith('Password reset e-mail not sent', { userId: 42 })
  })
})
