import { describe, expect, it, vi } from 'vitest'

const handleInstantEmail = vi.fn()
const handleDigestEmail = vi.fn()
vi.mock('../server/handle-notification-email.server', () => ({
  handleInstantEmail: (...args: unknown[]) => handleInstantEmail(...args),
  handleDigestEmail: (...args: unknown[]) => handleDigestEmail(...args),
}))

const { handleEmailWork } = await import('./handle-email-work.server')

describe('the e-mail queue’s worker', () => {
  // A job queued before notify() named its delivery is still put behind the bell once, under its queue id.
  it('hands an instant job its queue id, the same on each of its retries', async () => {
    const data = {
      type: 'notification-instant' as const,
      congregationId: 1,
      notificationType: 'board.document.deleted',
      recipientId: null,
      recipientRole: 'x',
      payload: '{}',
    }

    await handleEmailWork({ id: '12', data } as never)

    expect(handleInstantEmail).toHaveBeenCalledWith(data, '12')
  })
})

describe('the e-mail queue’s digest retries', () => {
  const digest = {
    type: 'notification-digest' as const,
    congregationId: 1,
    recipientId: 2,
    events: [],
    notificationEventIds: [],
  }

  it('tells the digest handler a retry is still to come, and that the last attempt is final', async () => {
    await handleEmailWork({ id: '3', data: digest, attemptsMade: 0, opts: { attempts: 3 } } as never)
    await handleEmailWork({ id: '3', data: digest, attemptsMade: 2, opts: { attempts: 3 } } as never)

    expect(handleDigestEmail).toHaveBeenNthCalledWith(1, digest, { finalAttempt: false })
    expect(handleDigestEmail).toHaveBeenNthCalledWith(2, digest, { finalAttempt: true })
  })
})
