import { describe, expect, it, vi } from 'vitest'

import { getManagementMetrics } from './get-management-metrics.server'

const NOW = new Date(2026, 7, 23)

function fakeDb({ territories = 0, active = 0, late = 0 } = {}) {
  return {
    territory: { count: vi.fn().mockResolvedValue(territories) },
    attribution: {
      count: vi.fn().mockImplementation(({ where }: { where: Record<string, unknown> }) => {
        if (where.lateDate != null) return Promise.resolve(late)
        return Promise.resolve(active)
      }),
    },
  }
}

describe('getManagementMetrics', () => {
  it('returns territory occupancy and late counts for a territories manager', async () => {
    const db = fakeDb({ territories: 24, active: 18, late: 3 })

    const metrics = await getManagementMetrics(db as never, 7, NOW, {
      includeTerritories: true,
    })

    expect(metrics.territories).toEqual({ total: 24, assigned: 18, late: 3 })
    // Late attributions are the still-running ones past their due date.
    // Every count names the congregation: the tenant index serves it, RLS alone does not.
    expect(db.territory.count).toHaveBeenCalledWith({ where: { congregationId: 7 } })
    expect(db.attribution.count).toHaveBeenCalledWith({
      where: { congregationId: 7, endDate: null, pausedAt: null, lateDate: { lt: NOW } },
    })
  })

  it('skips every query when nothing is requested', async () => {
    const db = fakeDb()

    const metrics = await getManagementMetrics(db as never, 7, NOW, {
      includeTerritories: false,
    })

    expect(metrics).toEqual({ territories: null })
    expect(db.territory.count).not.toHaveBeenCalled()
    expect(db.attribution.count).not.toHaveBeenCalled()
  })
})
