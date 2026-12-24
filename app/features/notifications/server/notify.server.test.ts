import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/email-queue.server', () => ({
  emailQueue: { add: vi.fn() },
}))

vi.mock('~/shared/infra/logger.server', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return { createLogger: () => stub, logger: stub, default: stub }
})

import { emailQueue } from '~/shared/infra/email-queue.server'
import { createLogger } from '~/shared/infra/logger.server'
import { SavepointLostError } from '~/shared/infra/savepoint.server'
import { notify } from './notify.server'

const mockDb = {
  notificationEvent: {
    updateMany: vi.fn(),
    create: vi.fn(),
  },
  $executeRawUnsafe: vi.fn(),
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('notify', () => {
  it('queues a debounced notification for board.document.created', async () => {
    mockDb.notificationEvent.updateMany.mockResolvedValue({ count: 0 })
    mockDb.notificationEvent.create.mockResolvedValue({ id: 1 })

    await notify(mockDb as never, {
      type: 'board.document.created',
      entityType: 'BoardDocument',
      entityId: 42,
      congregationId: 1,
      payload: { title: 'Test doc' },
    })

    // Should NOT push to email queue (debounced)
    expect(emailQueue.add).not.toHaveBeenCalled()

    // Should create a notification event in PostgreSQL
    expect(mockDb.notificationEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'board.document.created',
        entityType: 'BoardDocument',
        entityId: 42,
        debounceKey: 'BoardDocument:42:role:can-review-board-documents',
      }),
    })
  })

  it('sets debounceUntil ~10 minutes in the future for board.document.created', async () => {
    mockDb.notificationEvent.updateMany.mockResolvedValue({ count: 0 })
    mockDb.notificationEvent.create.mockResolvedValue({ id: 1 })

    const before = Date.now()
    await notify(mockDb as never, {
      type: 'board.document.created',
      entityType: 'BoardDocument',
      entityId: 42,
      congregationId: 1,
    })
    const after = Date.now()

    const createCall = mockDb.notificationEvent.create.mock.calls[0][0]
    const debounceUntil = new Date(createCall.data.debounceUntil).getTime()
    const tenMinutes = 10 * 60 * 1000

    expect(debounceUntil).toBeGreaterThanOrEqual(before + tenMinutes - 100)
    expect(debounceUntil).toBeLessThanOrEqual(after + tenMinutes + 100)
  })

  it('cancels pending events and sends nothing when deletion cancels a creation', async () => {
    mockDb.notificationEvent.updateMany.mockResolvedValue({ count: 1 })

    await notify(mockDb as never, {
      type: 'board.document.deleted',
      entityType: 'BoardDocument',
      entityId: 42,
      congregationId: 1,
    })

    // Cancelled a pending event — should NOT send email or create new event
    expect(emailQueue.add).not.toHaveBeenCalled()
    expect(mockDb.notificationEvent.create).not.toHaveBeenCalled()
  })

  it('sends a fallback instant notification when deletion finds nothing to cancel', async () => {
    mockDb.notificationEvent.updateMany.mockResolvedValue({ count: 0 })

    await notify(mockDb as never, {
      type: 'board.document.deleted',
      entityType: 'BoardDocument',
      entityId: 42,
      congregationId: 1,
      payload: { title: 'Removed doc' },
    })

    // No pending event cancelled — should push fallback to email queue
    expect(emailQueue.add).toHaveBeenCalledWith(
      'notification-instant',
      expect.objectContaining({
        type: 'notification-instant',
        notificationType: 'board.document.deleted',
        congregationId: 1,
      }),
    )
  })

  it('replaces a pending event of the same type on the same entity', async () => {
    // First call: cancel existing pending events of same type
    mockDb.notificationEvent.updateMany.mockResolvedValue({ count: 1 })
    mockDb.notificationEvent.create.mockResolvedValue({ id: 2 })

    await notify(mockDb as never, {
      type: 'board.document.created',
      entityType: 'BoardDocument',
      entityId: 42,
      congregationId: 1,
      payload: { title: 'Updated title' },
    })

    // Should cancel the old event
    expect(mockDb.notificationEvent.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        debounceKey: 'BoardDocument:42:role:can-review-board-documents',
        status: 'pending',
        type: 'board.document.created',
      }),
      data: expect.objectContaining({ status: 'cancelled' }),
    })

    // Should create a new one
    expect(mockDb.notificationEvent.create).toHaveBeenCalled()
  })

  it('skips unknown notification types', async () => {
    await notify(mockDb as never, {
      type: 'unknown.type',
      entityType: 'Unknown',
      entityId: 1,
      congregationId: 1,
    })

    expect(emailQueue.add).not.toHaveBeenCalled()
    expect(mockDb.notificationEvent.create).not.toHaveBeenCalled()
  })
})

describe('notify never blocks the action that calls it', () => {
  const debounced = {
    type: 'board.document.created',
    entityType: 'BoardDocument',
    entityId: 42,
    congregationId: 1,
    payload: { title: 'Test doc' },
  }

  it('a debounced notice that cannot be written is dropped and the action goes on', async () => {
    mockDb.notificationEvent.updateMany.mockResolvedValue({ count: 0 })
    mockDb.notificationEvent.create.mockRejectedValue(new Error('foreign key violation'))

    await expect(notify(mockDb as never, debounced)).resolves.toBe(false)
  })

  it('reports a notice written as written', async () => {
    mockDb.notificationEvent.updateMany.mockResolvedValue({ count: 0 })
    mockDb.notificationEvent.create.mockResolvedValue({ id: 1 })

    await expect(notify(mockDb as never, debounced)).resolves.toBe(true)
  })

  it('reports a type it does not know as not written', async () => {
    await expect(notify(mockDb as never, { ...debounced, type: 'no.such.type' })).resolves.toBe(false)
  })

  it('a lost transaction is not swallowed: the commit would drop what the action wrote', async () => {
    mockDb.$executeRawUnsafe.mockRejectedValueOnce(new Error('current transaction is aborted'))

    await expect(notify(mockDb as never, debounced)).rejects.toBeInstanceOf(SavepointLostError)
    expect(mockDb.notificationEvent.create).not.toHaveBeenCalled()
  })
})

describe('notify cancellation path never blocks the action either', () => {
  const deleted = {
    type: 'board.document.deleted',
    entityType: 'BoardDocument',
    entityId: 42,
    congregationId: 1,
    leavesAt: new Date(),
    payload: { title: 'Gone' },
  }

  it('a cancellation whose write fails is logged, returns false, and the action goes on', async () => {
    const logger = createLogger('notifications')
    mockDb.notificationEvent.updateMany.mockRejectedValueOnce(new Error('connection reset'))

    await expect(notify(mockDb as never, deleted)).resolves.toBe(false)
    expect(logger.error).toHaveBeenCalledWith(
      'Notification not written: the action goes on without it',
      expect.objectContaining({ type: 'board.document.deleted', entityId: 42 }),
    )
  })
})
