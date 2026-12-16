import { describe, expect, it, vi } from 'vitest'

const handleInstantEmail = vi.fn()
vi.mock('../server/handle-notification-email.server', () => ({
  handleInstantEmail: (...args: unknown[]) => handleInstantEmail(...args),
  handleDigestEmail: vi.fn(),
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
