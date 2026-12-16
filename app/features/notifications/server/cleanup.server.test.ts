import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    notificationEvent: {
      deleteMany: vi.fn(),
    },
    inboxNotification: {
      deleteMany: vi.fn(),
    },
  },
}))

vi.mock('~/shared/infra/logger.server', () => ({
  default: { info: vi.fn(), error: vi.fn() },
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

import { unscopedDb } from '~/shared/infra/db.server'
import { cleanupNotificationEvents } from './cleanup.server'

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(unscopedDb.inboxNotification.deleteMany).mockResolvedValue({ count: 0 })
})

describe('cleanupNotificationEvents', () => {
  it('deletes sent/cancelled events older than 7 days and failed events older than 30 days', async () => {
    const mockDeleteMany = vi.mocked(unscopedDb.notificationEvent.deleteMany)
    mockDeleteMany.mockResolvedValueOnce({ count: 5 }) // sent/cancelled
    mockDeleteMany.mockResolvedValueOnce({ count: 2 }) // failed

    const result = await cleanupNotificationEvents()

    expect(result).toBe(7)
    expect(mockDeleteMany).toHaveBeenCalledTimes(2)

    // First call: sent/cancelled
    const firstCall = mockDeleteMany.mock.calls[0][0]
    expect(firstCall?.where?.status).toEqual({ in: ['sent', 'cancelled'] })

    // Second call: failed
    const secondCall = mockDeleteMany.mock.calls[1][0]
    expect(secondCall?.where?.status).toBe('failed')
  })

  it('returns 0 when no events to clean', async () => {
    const mockDeleteMany = vi.mocked(unscopedDb.notificationEvent.deleteMany)
    mockDeleteMany.mockResolvedValue({ count: 0 })

    const result = await cleanupNotificationEvents()

    expect(result).toBe(0)
  })
})

describe('the bell’s notices', () => {
  it('go after 90 days, counted with the rest', async () => {
    vi.mocked(unscopedDb.notificationEvent.deleteMany).mockResolvedValue({ count: 0 })
    vi.mocked(unscopedDb.inboxNotification.deleteMany).mockResolvedValue({ count: 3 })

    const result = await cleanupNotificationEvents()

    expect(result).toBe(3)
    const before = vi.mocked(unscopedDb.inboxNotification.deleteMany).mock.calls[0]?.[0]?.where?.createdAt as {
      lt: Date
    }
    const days = (Date.now() - before.lt.getTime()) / 86_400_000
    expect(Math.round(days)).toBe(90)
  })
})
