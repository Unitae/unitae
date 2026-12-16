import { beforeEach, describe, expect, it, vi } from 'vitest'

class FakeWebPushError extends Error {
  constructor(public statusCode: number) {
    super(`push service answered ${statusCode}`)
  }
}
const sendNotification = vi.fn()
vi.mock('web-push', () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...args),
  WebPushError: FakeWebPushError,
}))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('./push-keys.server', () => ({
  pushKeys: async () => ({ publicKey: 'BCurrent', privateKey: 'secret' }),
}))

const { pushNotice } = await import('./push-notice.server')

const db = {
  pushDevice: { findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  userAccount: { findFirst: vi.fn() },
}
const device = (id: number, overrides: Record<string, unknown> = {}) => ({
  id,
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  p256dh: 'p',
  auth: 'a',
  vapidKey: 'BCurrent',
  ...overrides,
})
const NOTICE = {
  congregationId: 1,
  userId: 9,
  type: 'board.document.created',
  payloads: [{ title: 'Consignes', documentId: 4 }],
  inboxId: 77,
}
const push = () => pushNotice(db as never, NOTICE, { baseUrl: 'https://lilas.unitae.app' })
const forgotten = () =>
  db.pushDevice.deleteMany.mock.calls.map(([args]) => (args as { where: { id: number } }).where.id)

beforeEach(() => {
  vi.resetAllMocks()
  db.pushDevice.findMany.mockResolvedValue([device(1), device(2)])
  sendNotification.mockResolvedValue({ statusCode: 201 })
  db.userAccount.findFirst.mockResolvedValue({ pushHidesDetails: false })
})

describe('pushing a notice to its reader’s devices', () => {
  it('sends the bell’s words to every device, signed for the congregation, kept a day', async () => {
    await push()

    expect(sendNotification).toHaveBeenCalledTimes(2)
    const [subscription, payload, options] = sendNotification.mock.calls[0] ?? []
    expect(subscription).toEqual({
      endpoint: 'https://fcm.googleapis.com/fcm/send/1',
      keys: { p256dh: 'p', auth: 'a' },
    })
    expect(JSON.parse(payload as string)).toMatchObject({
      body: '« Consignes »',
      link: '/board/documents/4/edit',
      inboxId: 77,
    })
    expect(options).toMatchObject({
      TTL: 86_400,
      vapidDetails: { subject: 'https://lilas.unitae.app', publicKey: 'BCurrent', privateKey: 'secret' },
    })
  })

  it('forgets a device its push service no longer knows or refuses, and keeps one that failed otherwise', async () => {
    db.pushDevice.findMany.mockResolvedValue([device(1), device(2), device(3), device(4)])
    sendNotification
      .mockRejectedValueOnce(new FakeWebPushError(410))
      .mockRejectedValueOnce(new FakeWebPushError(404))
      .mockRejectedValueOnce(new FakeWebPushError(403))
      .mockRejectedValueOnce(new FakeWebPushError(503))

    await push()

    expect(forgotten().sort()).toEqual([1, 2, 3])
  })

  it('cuts long words well within what a push service takes, never inside a character', async () => {
    db.pushDevice.findMany.mockResolvedValue([device(1)])
    const title = `${'é'.repeat(4000)}😀`

    await pushNotice(db as never, { ...NOTICE, payloads: [{ title, documentId: 4 }] }, { baseUrl: 'https://x.test' })

    const payload = sendNotification.mock.calls[0]?.[1] as string
    const message = JSON.parse(payload)
    expect(Array.from(message.body as string)).toHaveLength(1000)
    expect(message.body.endsWith('…')).toBe(true)
    expect(new TextEncoder().encode(payload).length).toBeLessThan(3000)
  })

  it('forgets a device subscribed with other keys, or at an address that is not a push service’s, unsent', async () => {
    db.pushDevice.findMany.mockResolvedValue([
      device(3, { vapidKey: 'BOld' }),
      device(4, { endpoint: 'https://evil.example/hook' }),
    ])

    await push()

    expect(sendNotification).not.toHaveBeenCalled()
    expect(forgotten()).toEqual([3, 4])
  })

  // "Hide details": nothing of the notice on a lock screen, only that one arrived and from where; the tap still opens it.
  it('says only that a notification arrived when its reader hides the detail', async () => {
    db.userAccount.findFirst.mockResolvedValue({ pushHidesDetails: true })

    await push()

    const message = JSON.parse(sendNotification.mock.calls[0]?.[1] as string)
    expect(message).toEqual({
      title: 'Unitae',
      body: expect.not.stringContaining('Consignes'),
      link: '/board/documents/4/edit',
      inboxId: 77,
    })
    expect(JSON.stringify(message)).not.toContain('Consignes')
    // Not even the congregation: its name alone could say who the reader is.
    expect(JSON.stringify(message)).not.toContain('Lilas')
    expect(db.userAccount.findFirst.mock.calls[0]?.[0]?.where).toEqual({ id: 9, congregationId: 1 })
  })

  // A privacy choice never guessed away: unknown, or unreadable, the detail is not sent.
  it('hides the detail when the account’s choice cannot be read, and sends nothing when reading it fails', async () => {
    db.userAccount.findFirst.mockResolvedValue(null)
    await push()
    expect(JSON.stringify(sendNotification.mock.calls.map(call => call[1]))).not.toContain('Consignes')

    sendNotification.mockClear()
    db.userAccount.findFirst.mockRejectedValue(new Error('db down'))
    await expect(push()).resolves.toBeUndefined()
    expect(sendNotification).not.toHaveBeenCalled()
  })

  it('never fails the delivery', async () => {
    db.pushDevice.findMany.mockRejectedValue(new Error('db down'))

    await expect(push()).resolves.toBeUndefined()
  })

  it('sends nothing to an account with no device', async () => {
    db.pushDevice.findMany.mockResolvedValue([])

    await push()

    expect(sendNotification).not.toHaveBeenCalled()
  })
})

describe('who signs the pushes', () => {
  it('is the congregation’s address when it is https, else the project’s, unless the instance names one', async () => {
    const { pushSubjectOf } = await import('./push-notice.server')

    expect(pushSubjectOf({ baseUrl: 'https://lilas.unitae.app' })).toBe('https://lilas.unitae.app')
    expect(pushSubjectOf({ baseUrl: 'http://localhost:5173' })).toBe('https://github.com/Unitae/unitae')
    vi.stubEnv('UNITAE_PUSH_SUBJECT', 'mailto:ops@example.org')
    expect(pushSubjectOf({ baseUrl: 'https://lilas.unitae.app' })).toBe('mailto:ops@example.org')
    vi.unstubAllEnvs()
  })
})
