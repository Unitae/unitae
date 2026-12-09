import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    event: { findFirst: vi.fn(), findMany: vi.fn() },
    absence: { findFirst: vi.fn() },
    // Parts and duties are both items; the writers tell them apart by their schedule's kind.
    item: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    externalSpeaker: { findFirst: vi.fn() },
    // Row-lock helper stub — real SQL under integration tests, no-op in unit tests.
    $executeRaw: vi.fn().mockResolvedValue(0),
  },
}))

vi.mock('~/features/events/server/allowed-roles.server', () => ({
  getPartAssignmentAllowedRoleIds: vi.fn().mockResolvedValue([]),
  getServicePartAssignmentAllowedRoleIds: vi.fn().mockResolvedValue([]),
  resolveEligibleUserIds: vi.fn().mockResolvedValue([5]),
}))

const { checkDayOffConflict } = await import('./event-part-checks.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')
const allowedRoles = await import('~/features/events/server/allowed-roles.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(allowedRoles.getPartAssignmentAllowedRoleIds).mockResolvedValue([])
  vi.mocked(allowedRoles.getServicePartAssignmentAllowedRoleIds).mockResolvedValue([])
  // Default eligibility list contains user 5 — the user used by most existing tests.
  vi.mocked(allowedRoles.resolveEligibleUserIds).mockResolvedValue([5])
})

describe('checkDayOffConflict', () => {
  it('returns true when a day-off overlaps', async () => {
    vi.mocked(db.absence.findFirst).mockResolvedValue({ id: 1 } as never)
    const result = await checkDayOffConflict(db, 1, new Date(2026, 3, 14), new Date(2026, 3, 14), 1)
    expect(result).toBe(true)
  })

  it('returns false when no day-off overlaps', async () => {
    vi.mocked(db.absence.findFirst).mockResolvedValue(null as never)
    const result = await checkDayOffConflict(db, 1, new Date(2026, 3, 14), new Date(2026, 3, 14), 1)
    expect(result).toBe(false)
  })

  // Regression pin — the ID passed in is a Member.id (all call sites resolve participants via Member), and an absence
  // belongs to that record. A prior version matched it against the declaring account's id, which silently found nothing
  // whenever the account's id differed from the record's.
  it("finds absences by the person's record (not the declaring account)", async () => {
    vi.mocked(db.absence.findFirst).mockResolvedValue(null as never)
    const memberId = 5000

    await checkDayOffConflict(db, memberId, new Date(2026, 3, 14), new Date(2026, 3, 14), 1)

    const where = vi.mocked(db.absence.findFirst).mock.calls[0][0]?.where as Record<string, unknown>
    expect(where.memberId).toBe(memberId)
    expect(where).not.toHaveProperty('accountId')
  })
})
