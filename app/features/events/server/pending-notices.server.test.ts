import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { item: { findMany: vi.fn() }, notificationEvent: { updateMany: vi.fn() } },
}))

const { cancelPendingAssignmentNotices } = await import('./pending-notices.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
})

describe('cancelPendingAssignmentNotices', () => {
  it('runs no query and cancels nothing for an empty list of items', async () => {
    expect(await cancelPendingAssignmentNotices(db as never, 42, [])).toBe(0)

    expect(db.item.findMany).not.toHaveBeenCalled()
    expect(db.notificationEvent.updateMany).not.toHaveBeenCalled()
  })

  // Item 1001 mirrors the old part row 100: a notice the previous image wrote names the old row, so both are cancelled.
  it('cancels the notice naming an item and the notice naming the old row it mirrors', async () => {
    vi.mocked(db.item.findMany).mockResolvedValue([{ legacyPartId: 100, legacyServiceId: null }] as never)
    vi.mocked(db.notificationEvent.updateMany).mockResolvedValue({ count: 2 } as never)

    const cancelled = await cancelPendingAssignmentNotices(db as never, 42, [1001])

    expect(cancelled).toBe(2)
    expect(db.notificationEvent.updateMany).toHaveBeenCalledWith({
      where: {
        congregationId: 42,
        status: 'pending',
        // Someone told they no longer have one still is.
        type: { not: 'programme.assignment.unassigned' },
        OR: [
          { entityType: 'Item', entityId: { in: [1001] } },
          { entityType: 'EventPart', entityId: { in: [100] } },
        ],
      },
      data: { status: 'cancelled', processedAt: expect.any(Date) },
    })
  })
})
