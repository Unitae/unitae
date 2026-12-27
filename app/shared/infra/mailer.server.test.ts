import { beforeEach, describe, expect, it, vi } from 'vitest'

// The Resend SDK resolves — it does NOT throw — when the API rejects a send
// (unverified domain, invalid `from`, rate limit). It signals failure through
// the `error` field of the resolved value. Every call site in this codebase
// treated a resolved promise as "delivered", so those rejections were silently
// swallowed. These tests pin `sendEmail` as the single place that converts an
// `error` payload into a thrown error.
const sendMock = vi.hoisted(() => vi.fn())
const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }))

vi.mock('./logger.server', () => ({ createLogger: () => logger }))
vi.mock('resend', () => ({
  // Must be constructible — `getMailer` calls `new Resend(...)`.
  Resend: class {
    emails = { send: sendMock }
  },
}))

const { isEmailConfigured, sendEmail } = await import('./mailer.server')

const PAYLOAD = { to: 'recipient@test.org', from: 'Congré <noreply@test.org>', subject: 'Sujet', react: null }

beforeEach(() => {
  // clear, not reset: the Resend instance is cached at module scope, so
  // wiping implementations would leave later tests with a dead `send`.
  vi.clearAllMocks()
})

describe('sendEmail', () => {
  it('resolves with the Resend message id when the API accepts the send', async () => {
    sendMock.mockResolvedValue({ data: { id: 'msg_sentinel_42' }, error: null })

    await expect(sendEmail(PAYLOAD as never)).resolves.toEqual({ id: 'msg_sentinel_42' })
  })

  it('throws when the API rejects the send, surfacing the Resend message', async () => {
    sendMock.mockResolvedValue({
      data: null,
      error: { name: 'validation_error', message: 'The us.example.org domain is not verified' },
    })

    await expect(sendEmail(PAYLOAD as never)).rejects.toThrow('The us.example.org domain is not verified')
  })

  it('throws when the API rejects the send without a usable message', async () => {
    sendMock.mockResolvedValue({ data: null, error: { name: 'rate_limit_exceeded' } })

    await expect(sendEmail(PAYLOAD as never)).rejects.toThrow('rate_limit_exceeded')
  })

  it('propagates a transport-level rejection unchanged', async () => {
    sendMock.mockRejectedValue(new Error('ECONNRESET'))

    await expect(sendEmail(PAYLOAD as never)).rejects.toThrow('ECONNRESET')
  })
})

describe('sendEmail with a time limit', () => {
  // As the SDK does: an aborted request resolves with a general error, like any network failure.
  function answerOnlyWhenAborted() {
    sendMock.mockImplementation(
      (_payload: unknown, { signal }: { signal: AbortSignal }) =>
        new Promise(resolve => {
          signal.addEventListener('abort', () =>
            resolve({ data: null, error: { name: 'application_error', message: 'Unable to fetch data.' } }),
          )
        }),
    )
  }

  it('gives up on a provider that does not answer, and says so', async () => {
    answerOnlyWhenAborted()

    await expect(sendEmail(PAYLOAD as never, { timeoutMs: 20 })).rejects.toThrow('did not answer within 20 ms')
  })

  it('keeps the provider’s own refusal when it comes in time', async () => {
    sendMock.mockResolvedValue({ data: null, error: { message: 'Domain not verified' } })

    await expect(sendEmail(PAYLOAD as never, { timeoutMs: 5000 })).rejects.toThrow('Domain not verified')
  })

  // The worker retries a send that throws: a limit there could send the same message twice.
  it('sets no limit unless asked', async () => {
    sendMock.mockResolvedValue({ data: { id: 'msg_3' }, error: null })

    await sendEmail(PAYLOAD as never)

    expect(sendMock.mock.calls[0][1].signal).toBeUndefined()
    expect(sendMock.mock.calls[0][1].idempotencyKey).toBeUndefined()
  })
})

describe('sendEmail with a key', () => {
  it('hands the key to Resend, which sends one message for it', async () => {
    sendMock.mockResolvedValue({ data: { id: 'msg_4' }, error: null })

    await expect(sendEmail(PAYLOAD as never, { idempotencyKey: 'notice/1' })).resolves.toEqual({ id: 'msg_4' })
    expect(sendMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ idempotencyKey: 'notice/1' }))
  })

  it('does not fail when a first message went out under the key with other words', async () => {
    sendMock.mockResolvedValue({ data: null, error: { name: 'invalid_idempotent_request', message: 'Modified' } })

    const send = { idempotencyKey: 'notice/1', about: { userId: 7 } }
    await expect(sendEmail(PAYLOAD as never, send)).resolves.toBeNull()
    // The key is a hash: the log says whose message it was.
    expect(logger.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ userId: 7, idempotencyKey: 'notice/1', reason: 'Modified' }),
    )
  })

  it('still fails while the first one is under way, so that the caller tries again', async () => {
    sendMock.mockResolvedValue({
      data: null,
      error: { name: 'concurrent_idempotent_requests', message: 'In progress' },
    })

    await expect(sendEmail(PAYLOAD as never, { idempotencyKey: 'notice/1' })).rejects.toThrow('In progress')
  })
})

describe('sendEmail to the demo’s invented addresses', () => {
  // The demo's people live at demo.unitae.app and its visiting speakers at example.org: invented addresses, which
  // would bounce and still cost sending quota. Nothing leaves for them, whoever triggers the e-mail.
  it('sends nothing when every recipient is invented', async () => {
    await expect(
      sendEmail({ ...PAYLOAD, to: ['marc.dupont+x7k2p@demo.unitae.app', 'paul.orateur@example.org'] } as never),
    ).resolves.toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('sends to the real recipients only', async () => {
    sendMock.mockResolvedValue({ data: { id: 'msg_1' }, error: null })

    await sendEmail({ ...PAYLOAD, to: ['marc.dupont@demo.unitae.app', 'real@test.org'], cc: 'x@example.com' } as never)

    expect(sendMock).toHaveBeenCalledWith(expect.objectContaining({ to: ['real@test.org'], cc: [] }), expect.anything())
  })

  it('sends to a real copy when only the main recipient is invented', async () => {
    sendMock.mockResolvedValue({ data: { id: 'msg_2' }, error: null })

    await sendEmail({ ...PAYLOAD, to: 'paul.orateur@example.org', cc: ['coordinator@test.org'] } as never)

    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: ['coordinator@test.org'], cc: [] }),
      expect.anything(),
    )
  })

  it('reads an address written with a name', async () => {
    await expect(sendEmail({ ...PAYLOAD, to: 'Marc Dupont <marc@demo.unitae.app>' } as never)).resolves.toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })
})

describe('isEmailConfigured', () => {
  it('says whether this installation can send e-mail at all: only with a Resend key', () => {
    vi.stubEnv('RESEND_API_KEY', 're_sentinel')
    expect(isEmailConfigured()).toBe(true)

    vi.stubEnv('RESEND_API_KEY', '')
    expect(isEmailConfigured()).toBe(false)

    vi.unstubAllEnvs()
  })
})
