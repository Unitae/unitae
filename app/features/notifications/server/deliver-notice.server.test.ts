import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({ unscopedDb: {} }))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('~/shared/infra/mailer.server', () => ({ sendEmail: vi.fn() }))
const keepForInbox = vi.fn()
vi.mock('./inbox.server', () => ({ keepForInbox: (...args: unknown[]) => keepForInbox(...args) }))
const pushNotice = vi.fn()
vi.mock('./push-notice.server', () => ({ pushNotice: (...args: unknown[]) => pushNotice(...args) }))

const { deliverNotice } = await import('./deliver-notice.server')
const { sendEmail } = await import('~/shared/infra/mailer.server')

const RECIPIENT = { userId: 7, email: 'a@test.org', firstname: 'A', locale: null }
const CONGREGATION = { id: 1, baseUrl: 'https://x.test', emailFrom: 'x', displayName: 'X', locale: 'en' } as never
const deliver = (delivery: { mail: boolean; push: boolean }) =>
  deliverNotice('territory.sync.completed', ['{}'], RECIPIENT, CONGREGATION, { source: 'job:1', ...delivery })

beforeEach(() => {
  vi.resetAllMocks()
  keepForInbox.mockResolvedValue({ inboxId: 5 })
})

describe('a notice to one recipient', () => {
  it('pushes a new bell row to their devices, then mails it', async () => {
    await deliver({ mail: true, push: true })

    expect(pushNotice.mock.calls[0]?.[1]).toMatchObject({ userId: 7, inboxId: 5, type: 'territory.sync.completed' })
    expect(sendEmail).toHaveBeenCalledOnce()
  })

  // Run again after a failure, the bell's row is there already: the devices got it the first time.
  it('pushes nothing for a row that was there already', async () => {
    keepForInbox.mockResolvedValue({ inboxId: null })

    await deliver({ mail: true, push: true })

    expect(pushNotice).not.toHaveBeenCalled()
  })

  it('pushes nothing to whoever turned push off, or a demo copy, and still mails who kept the e-mail', async () => {
    await deliver({ mail: true, push: false })

    expect(pushNotice).not.toHaveBeenCalled()
    expect(sendEmail).toHaveBeenCalledOnce()
  })

  it('pushes with the e-mail turned off', async () => {
    await deliver({ mail: false, push: true })

    expect(pushNotice).toHaveBeenCalledOnce()
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('sends nothing, pushed or mailed, for a notice the bell cannot word', async () => {
    keepForInbox.mockResolvedValue(false)

    expect(await deliver({ mail: true, push: true })).toBe('permanent-failure')
    expect(pushNotice).not.toHaveBeenCalled()
    expect(sendEmail).not.toHaveBeenCalled()
  })
})

// A job may run again without knowing whether its e-mail left: the mailer sends one per key.
describe('the key of a notice’s e-mail', () => {
  const keyOf = async (source: string, userId = 7, congregation: object = {}) => {
    vi.mocked(sendEmail).mockClear()
    const to = { ...RECIPIENT, userId }
    const from = { ...(CONGREGATION as object), ...congregation } as never
    await deliverNotice('territory.sync.completed', ['{}'], to, from, { source, mail: true, push: false })
    return vi.mocked(sendEmail).mock.calls[0]?.[1]?.idempotencyKey
  }

  it('is the same each time one delivery runs', async () => {
    const first = await keyOf('event:12,13')

    expect(first).toBeTruthy()
    expect(await keyOf('event:12,13')).toBe(first)
  })

  it('differs for another notice, another recipient, another congregation and another instance', async () => {
    const keys = [
      await keyOf('event:12,13'),
      await keyOf('event:12'),
      await keyOf('event:12,13', 8),
      await keyOf('event:12,13', 7, { id: 2 }),
      await keyOf('event:12,13', 7, { baseUrl: 'https://other.test' }),
    ]

    expect(new Set(keys).size).toBe(5)
  })

  it('stays within the 256 characters the mailer takes, however many notices are told together', async () => {
    const ids = Array.from({ length: 400 }, (_, i) => 100_000 + i)

    expect((await keyOf(`event:${ids.join(',')}`))?.length).toBeLessThanOrEqual(256)
  })
})
