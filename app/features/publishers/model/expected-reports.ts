import { zonedNow } from '~/shared/utils/zoned-now'
import type { ActivityMonth } from './activity-months'

interface ExpectedMember {
  createdAt: Date
  /** When a student became a publisher; null for someone added as a publisher. */
  publisherSince: Date | null
}

const ordinal = ({ month, year }: ActivityMonth) => year * 12 + month

function monthIn(timezone: string, at: Date): ActivityMonth {
  const local = zonedNow(timezone, at)
  return { month: local.getMonth(), year: local.getFullYear() }
}

/**
 * The first month a publisher owes a report for, on the congregation's calendar: the one they were added in or, for a
 * former student, the one they became a publisher in.
 */
export function reportsExpectedFrom(member: ExpectedMember, timezone: string): ActivityMonth {
  return monthIn(timezone, member.publisherSince ?? member.createdAt)
}

/** Whether a former student was not yet a publisher that month. */
export function wasStudentIn(
  { month, year }: ActivityMonth,
  { publisherSince }: Pick<ExpectedMember, 'publisherSince'>,
  timezone: string,
): boolean {
  return publisherSince != null && ordinal({ month, year }) < ordinal(monthIn(timezone, publisherSince))
}
