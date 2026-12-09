import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    event: { findFirst: vi.fn(), findMany: vi.fn() },
    absence: { findFirst: vi.fn() },
    // Parts and duties are both items; the writers tell them apart by their schedule's kind.
    item: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    externalSpeaker: { findFirst: vi.fn() },
    member: { findFirst: vi.fn() },
    publisherGroup: { findFirst: vi.fn() },
    // The audit of who is given or taken off a part or a duty: written in the same transaction.
    auditLog: { create: vi.fn() },
    // Row-lock helper stub — real SQL under integration tests, no-op in unit tests.
    $executeRaw: vi.fn().mockResolvedValue(0),
  },
}))

vi.mock('~/features/events/server/allowed-roles.server', () => ({
  getPartAssignmentAllowedRoleIds: vi.fn().mockResolvedValue([]),
  getServicePartAssignmentAllowedRoleIds: vi.fn().mockResolvedValue([]),
  resolveEligibleUserIds: vi.fn().mockResolvedValue([5]),
}))

const { assignServicePart, unassignServicePart } = await import('./event-service-assignments.server')
const { assignPart } = await import('./event-part-assignments.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')
const allowedRoles = await import('~/features/events/server/allowed-roles.server')

// Matches the shared "absence" copy in DAY_OFF_MESSAGE without pinning the
// exact French string, so a wording tweak in the policy file doesn't force a
// test churn (the policy test already pins the exact strings).
const DAY_OFF_MESSAGE_PATTERN = /absence/i

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(allowedRoles.getPartAssignmentAllowedRoleIds).mockResolvedValue([])
  vi.mocked(allowedRoles.getServicePartAssignmentAllowedRoleIds).mockResolvedValue([])
  // Default eligibility list contains user 5 — the user used by most existing tests.
  vi.mocked(allowedRoles.resolveEligibleUserIds).mockResolvedValue([5])
})

describe('assignServicePart', () => {
  it('returns error when assignment not found', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue(null as never)
    const result = await assignServicePart(db, 999, 5, 1, 1)
    expect(result).toHaveProperty('error')
  })

  it('acquires a row lock on the service-role assignment before reading it', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      event: { startDate: new Date(2026, 3, 14), endDate: new Date(2026, 3, 14) },
    } as never)
    vi.mocked(db.absence.findFirst).mockResolvedValue(null as never)
    vi.mocked(db.item.update).mockResolvedValue({ id: 1 } as never)

    await assignServicePart(db, 1, 5, 1, 1)

    const lockOrder = vi.mocked(db.$executeRaw).mock.invocationCallOrder[0]
    const findOrder = vi.mocked(db.item.findFirst).mock.invocationCallOrder[0]
    expect(lockOrder).toBeLessThan(findOrder)
  })

  // Mirrors the same change on the part-assignment writer — day-off conflicts
  // no longer block the save; they surface via hasConflict=true and block
  // release downstream.
  it('saves assignment with hasConflict=true when assignee has a day-off conflict', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      event: { startDate: new Date(2026, 3, 14), endDate: new Date(2026, 3, 14) },
    } as never)
    vi.mocked(db.absence.findFirst).mockResolvedValue({ id: 99 } as never)
    vi.mocked(db.item.update).mockResolvedValue({ id: 1, assigneeId: 5 } as never)

    const result = await assignServicePart(db, 1, 5, 1, 1)

    expect(result).toHaveProperty('assignment')
    const updateCall = vi.mocked(db.item.update).mock.calls[0][0]
    expect(updateCall?.data).toMatchObject({ hasConflict: true })
  })

  it('updates assignment with hasConflict=false when no conflict', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      event: { startDate: new Date(2026, 3, 14), endDate: new Date(2026, 3, 14) },
    } as never)
    vi.mocked(db.absence.findFirst).mockResolvedValue(null as never)
    vi.mocked(db.item.update).mockResolvedValue({ id: 1, assigneeId: 5 } as never)

    const result = await assignServicePart(db, 1, 5, 1, 1)
    expect(result).toHaveProperty('assignment')
    const updateCall = vi.mocked(db.item.update).mock.calls[0][0]
    expect(updateCall?.data).toMatchObject({ hasConflict: false })
  })

  // Regression pin — same rule as assignPart: published schedules must block.
  it('flags, never refuses, a conflict on an item outside any schedule, whatever the event says', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      eventId: 9,
      schedule: null,
      event: { status: 'released', startDate: new Date(2026, 3, 14), endDate: new Date(2026, 3, 14) },
    } as never)
    vi.mocked(db.absence.findFirst).mockResolvedValue({ id: 99 } as never)
    vi.mocked(db.item.update).mockResolvedValue({ id: 1, assigneeId: 5 } as never)

    expect(await assignServicePart(db, 1, 5, 1, 1)).toHaveProperty('assignment')
    expect(await assignPart(db, 1, 5, null, null, 'Topic', 1, 1)).toHaveProperty('assignment')
    for (const [call] of vi.mocked(db.item.update).mock.calls) expect(call?.data).toMatchObject({ hasConflict: true })
  })

  it('BLOCKS assignServicePart on a PUBLISHED schedule when the assignee has a day-off conflict', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      schedule: { status: 'published' },
      // The event reads otherwise: the item's own schedule decides.
      event: { status: 'draft', startDate: new Date(2026, 3, 14), endDate: new Date(2026, 3, 14) },
    } as never)
    vi.mocked(db.absence.findFirst).mockResolvedValue({ id: 99 } as never)

    const result = await assignServicePart(db, 1, 5, 1, 1)

    expect(result).toEqual({ error: expect.stringMatching(DAY_OFF_MESSAGE_PATTERN) })
    expect(db.item.update).not.toHaveBeenCalled()
  })

  it('still saves with hasConflict=true on a DRAFT schedule when a day-off conflict exists', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      schedule: { status: 'draft' },
      event: { status: 'released', startDate: new Date(2026, 3, 14), endDate: new Date(2026, 3, 14) },
    } as never)
    vi.mocked(db.absence.findFirst).mockResolvedValue({ id: 99 } as never)
    vi.mocked(db.item.update).mockResolvedValue({ id: 1, assigneeId: 5 } as never)

    const result = await assignServicePart(db, 1, 5, 1, 1)

    expect(result).toHaveProperty('assignment')
    const updateCall = vi.mocked(db.item.update).mock.calls[0][0]
    expect(updateCall?.data).toMatchObject({ hasConflict: true })
  })

  it('returns the previous assigneeId on success', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      assigneeId: 8,
      event: { startDate: new Date(2026, 3, 14), endDate: new Date(2026, 3, 14) },
    } as never)
    vi.mocked(db.absence.findFirst).mockResolvedValue(null as never)
    vi.mocked(db.item.update).mockResolvedValue({ id: 1, assigneeId: 5 } as never)

    const result = await assignServicePart(db, 1, 5, 1, 1)
    expect(result).toMatchObject({ previousAssigneeId: 8 })
  })

  it('returns null previous ID when the service role had no prior assignee', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      assigneeId: null,
      event: { startDate: new Date(2026, 3, 14), endDate: new Date(2026, 3, 14) },
    } as never)
    vi.mocked(db.absence.findFirst).mockResolvedValue(null as never)
    vi.mocked(db.item.update).mockResolvedValue({ id: 1, assigneeId: 5 } as never)

    const result = await assignServicePart(db, 1, 5, 1, 1)
    expect(result).toMatchObject({ previousAssigneeId: null })
  })

  it('rejects when assignee is not in the eligible role set', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      event: { startDate: new Date(2026, 3, 14), endDate: new Date(2026, 3, 14) },
    } as never)
    vi.mocked(allowedRoles.getServicePartAssignmentAllowedRoleIds).mockResolvedValueOnce([99])
    vi.mocked(allowedRoles.resolveEligibleUserIds).mockResolvedValueOnce([42])

    const result = await assignServicePart(db, 1, 5, 1, 1)
    expect(result).toHaveProperty('error')
    expect(db.item.update).not.toHaveBeenCalled()
  })
})

describe('unassignServicePart', () => {
  it('resets assignee to null and returns the updated assignment', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      name: 'Talk',
      eventId: 1,
      event: { name: 'Meeting' },
      assigneeId: 8,
    } as never)
    const updated = { id: 1, assigneeId: null, hasConflict: false }
    vi.mocked(db.item.update).mockResolvedValue(updated as never)

    const result = await unassignServicePart(db, 1, 1, 1)
    expect(result).toMatchObject({ assignment: updated })
  })

  it('returns the previous assigneeId so the route can notify them', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      name: 'Talk',
      eventId: 1,
      event: { name: 'Meeting' },
      assigneeId: 8,
    } as never)
    vi.mocked(db.item.update).mockResolvedValue({ id: 1 } as never)

    const result = await unassignServicePart(db, 1, 1, 1)
    expect(result).toMatchObject({ previousAssigneeId: 8 })
  })

  it('returns null previous ID when the service role was already empty', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue({
      id: 1,
      name: 'Talk',
      eventId: 1,
      event: { name: 'Meeting' },
      assigneeId: null,
    } as never)
    vi.mocked(db.item.update).mockResolvedValue({ id: 1 } as never)

    const result = await unassignServicePart(db, 1, 1, 1)
    expect(result).toMatchObject({ previousAssigneeId: null })
  })

  it('returns null when the assignment does not exist', async () => {
    vi.mocked(db.item.findFirst).mockResolvedValue(null as never)

    const result = await unassignServicePart(db, 999, 1, 1)
    expect(result).toBeNull()
    expect(db.item.update).not.toHaveBeenCalled()
  })
})
