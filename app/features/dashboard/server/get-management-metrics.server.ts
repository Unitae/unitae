import type { TransactionClient } from '~/shared/infra/db.server'

/** `null` blocks mean "not requested for this caller's permissions", never an error. */
export interface ManagementMetrics {
  territories: { total: number; assigned: number; late: number } | null
  publishers: { total: number } | null
}

interface ManagementMetricsOptions {
  includeTerritories: boolean
  includePublishers: boolean
}

/**
 * Congregation-wide counters for the dashboard metrics row, gated per
 * permission so a member never pays for (or sees) numbers they can't act on.
 * Runs inside `withScope`. Every count also names the congregation: RLS bounds the rows, but its policy is not an
 * index condition, so the explicit `congregationId` is what lets the planner use the tenant index.
 */
export async function getManagementMetrics(
  db: TransactionClient,
  congregationId: number,
  now: Date,
  options: ManagementMetricsOptions,
): Promise<ManagementMetrics> {
  // One query at a time on the transaction's client.
  const territoryCounts = options.includeTerritories
    ? [
        await db.territory.count({ where: { congregationId } }),
        await db.attribution.count({ where: { congregationId, endDate: null } }),
        // Paused attributions have a frozen clock — they are never late.
        await db.attribution.count({ where: { congregationId, endDate: null, pausedAt: null, lateDate: { lt: now } } }),
      ]
    : null
  const publisherCount = options.includePublishers
    ? await db.member.count({ where: { isPublisher: true, leftAt: null } })
    : null

  return {
    territories: territoryCounts
      ? { total: territoryCounts[0], assigned: territoryCounts[1], late: territoryCounts[2] }
      : null,
    publishers: publisherCount != null ? { total: publisherCount } : null,
  }
}
