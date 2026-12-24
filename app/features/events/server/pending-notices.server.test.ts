import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    item: { findMany: vi.fn() },
    notificationEvent: { updateMany: vi.fn(), findMany: vi.fn() },
  },
}))

const { cancelPendingAssignmentNotices } = await import('./pending-notices.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.notificationEvent.findMany).mockResolvedValue([] as never)
})

describe('cancelPendingAssignmentNotices', () => {
  it('runs no query and cancels nothing for an empty list of items', async () => {
    expect(await cancelPendingAssignmentNotices(db as never, 42, [])).toBe(0)

    expect(db.item.findMany).not.toHaveBeenCalled()
    expect(db.notificationEvent.updateMany).not.toHaveBeenCalled()
  })

  // A notice is matched by its item alone: the item's notices are cancelled, the unassigned ones kept.
  it('cancels the notices naming these items, and no other', async () => {
    vi.mocked(db.notificationEvent.updateMany).mockResolvedValue({ count: 2 } as never)

    const cancelled = await cancelPendingAssignmentNotices(db as never, 42, [1001])

    expect(cancelled).toBe(2)
    expect(db.item.findMany).not.toHaveBeenCalled()
    expect(db.notificationEvent.updateMany).toHaveBeenCalledWith({
      where: {
        congregationId: 42,
        status: 'pending',
        // Someone told they no longer have one still is.
        type: { not: 'programme.assignment.unassigned' },
        entityType: 'Item',
        entityId: { in: [1001] },
      },
      data: { status: 'cancelled', processedAt: expect.any(Date) },
    })
  })

  // A reminder written before its lines named their item has no itemId: a withdrawal cannot find its line, so the line is
  // sent as written, and a payload that is not an object is left alone rather than failing the withdrawal.
  it('keeps reminder lines that carry no item, and leaves a malformed reminder payload alone', async () => {
    vi.mocked(db.notificationEvent.findMany).mockResolvedValue([
      {
        id: 301,
        payload: JSON.stringify({ assignments: [{ eventId: 1, assignmentName: 'Legacy' }], link: '/board' }),
      },
      { id: 302, payload: 'not json' },
      { id: 303, payload: JSON.stringify(['not', 'an', 'object']) },
    ] as never)

    vi.mocked(db.notificationEvent.updateMany).mockResolvedValue({ count: 0 } as never)

    const cancelled = await cancelPendingAssignmentNotices(db as never, 42, [1001])

    expect(cancelled).toBe(0)
    const writes = vi.mocked(db.notificationEvent.updateMany).mock.calls
    // Only the item's own notice update, never a rewrite or a cancellation of the reminders above.
    expect(writes.every(([args]) => (args as { where: { entityType?: string } }).where.entityType === 'Item')).toBe(
      true,
    )
  })
})
