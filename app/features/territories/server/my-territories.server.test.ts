import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    attribution: { findMany: vi.fn(), findFirst: vi.fn() },
  },
}))

const { getUserTerritoriesWithDetails, getUserTerritoryDetail } = await import('./my-territories.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')
const { dayOf } = await import('~/shared/utils/calendar-day')

// The dates below are the machine's midnights, so their days are read in its zone.
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2025, 3, 15)) // 15 April 2025
})

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

describe('getUserTerritoriesWithDetails', () => {
  it('excludes paused attributions by default', async () => {
    vi.mocked(db.attribution.findMany).mockResolvedValue([])

    await getUserTerritoriesWithDetails(db as never, 1, { timeZone })

    const where = vi.mocked(db.attribution.findMany).mock.calls[0][0]?.where
    expect(where).toMatchObject({ pausedAt: null })
  })

  it('includes paused attributions when includePaused is set', async () => {
    vi.mocked(db.attribution.findMany).mockResolvedValue([])

    await getUserTerritoriesWithDetails(db as never, 1, { includePaused: true, timeZone })

    const where = vi.mocked(db.attribution.findMany).mock.calls[0][0]?.where
    expect(where).not.toHaveProperty('pausedAt')
  })

  it('returns empty array when user has no active attributions', async () => {
    vi.mocked(db.attribution.findMany).mockResolvedValue([])

    const result = await getUserTerritoriesWithDetails(db, 42, { timeZone })
    expect(result).toEqual([])
  })

  it('appends computed status to each attribution', async () => {
    vi.mocked(db.attribution.findMany).mockResolvedValue([
      {
        id: 1,
        startDate: new Date(2025, 2, 1),
        lateDate: new Date(2025, 3, 10), // overdue
        type: 'Default',
        territory: { id: 1, number: 'T-1', type: 'doors-to-doors', entrances: [] },
      },
      {
        id: 2,
        startDate: new Date(2025, 3, 1),
        lateDate: new Date(2025, 4, 15), // on-time
        type: 'Phone',
        territory: { id: 2, number: 'T-2', type: 'doors-to-doors', entrances: [] },
      },
    ] as never)

    const result = await getUserTerritoriesWithDetails(db, 1, { timeZone })

    expect(result).toHaveLength(2)
    expect(result[0].status).toBe('overdue')
    expect(result[0].type).toBe('Default')
    expect(result[1].status).toBe('on-time')
    expect(result[1].type).toBe('Phone')
  })

  // Far west of any server: the day entered at the server's midnight is still the day before there.
  it("reads the days entered in the congregation's zone as the same days", async () => {
    vi.setSystemTime(new Date('2026-12-30T20:00:00Z')) // 30 December, 10:00 in Honolulu
    vi.mocked(db.attribution.findMany).mockResolvedValue([
      {
        id: 1,
        startDate: new Date(2026, 9, 2), // entered as 2 October
        lateDate: new Date(2026, 11, 31), // entered as 31 December
        type: 'Default',
        territory: { id: 1, number: 'T-1', type: 'doors-to-doors', entrances: [] },
      },
    ] as never)

    const [loan] = await getUserTerritoriesWithDetails(db, 1, { timeZone: 'Pacific/Honolulu' })

    expect(loan.status).toBe('due-soon')
    expect(dayOf(loan.lateDate, 'Pacific/Honolulu')).toBe('2026-12-31')
    expect(dayOf(loan.startDate, 'Pacific/Honolulu')).toBe('2026-10-02')
  })
})

describe('getUserTerritoryDetail', () => {
  it('returns null when user has no active attribution for the territory', async () => {
    vi.mocked(db.attribution.findFirst).mockResolvedValue(null)

    const result = await getUserTerritoryDetail(db, 42, 999)
    expect(result).toBeNull()
  })
})
