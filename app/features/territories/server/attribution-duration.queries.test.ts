import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveDurationDays } from './attribution-duration.queries'

const DAYS: Record<string, number> = { Classical: 90, Phone: 21, Commerces: 60, '6f1d2a34-hostel': 45 }
const findFirst = vi.fn()
const db = { territoryKind: { findFirst } } as never

beforeEach(() => {
  findFirst.mockReset().mockImplementation(async (args: { where: { key: string } }) => {
    const durationDays = DAYS[args.where.key]
    return durationDays == null ? null : { durationDays }
  })
})

// How long an attribution runs before it is due back: what its type of territory says, or the Phone type for phone work.

describe('resolveDurationDays', () => {
  it.each([
    ['Default', 'Classical', 90],
    ['Default', 'Commerces', 60],
    ['Default', '6f1d2a34-hostel', 45],
    ['Phone', 'Classical', 21],
    ['Default', 'Phone', 21],
  ] as const)('runs by %s on %s for %i days', async (method, kind, days) => {
    expect(await resolveDurationDays(db, method, kind, 4)).toBe(days)
    expect(findFirst.mock.lastCall?.[0].where.congregationId).toBe(4)
  })

  it('refuses a type the congregation does not have, rather than guessing', async () => {
    await expect(resolveDurationDays(db, 'Default', 'castle', 4)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
