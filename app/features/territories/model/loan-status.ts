import { dayOf, daysBetween } from '~/shared/utils/calendar-day'

import { DAYS_BEFORE_DUE } from './reminder-morning'

/** How close a held territory is to its due day, as its holder sees it. */
export type TerritoryStatus = 'on-time' | 'due-soon' | 'overdue'

/**
 * A loan's status on `now`, counted in calendar days in the congregation's zone: overdue from its due day on, due soon
 * within the week before it — the week its reminder announces — and on time before that. The due day is read in the
 * zone as the reminder reads it, so the home page, My territories and the reminder agree on the day.
 */
export function loanStatus(lateDate: Date, now: Date, timeZone: string): TerritoryStatus {
  const left = daysBetween(dayOf(now, timeZone), dayOf(lateDate, timeZone))
  if (left <= 0) return 'overdue'
  if (left <= DAYS_BEFORE_DUE) return 'due-soon'
  return 'on-time'
}
