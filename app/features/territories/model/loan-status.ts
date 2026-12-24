import { dayOf, daysBetween } from '~/shared/utils/calendar-day'

import { DAYS_BEFORE_DUE } from './reminder-morning'

/** How close a held territory is to its due day, as its holder sees it. */
export type TerritoryStatus = 'on-time' | 'due-soon' | 'overdue'

/**
 * A loan's status on `now`, counted in calendar days in the congregation's zone: overdue from its due day on, due soon
 * within the week before it — the week its reminder announces — and on time before that. `lateDate` is the start of the
 * due day in that zone (`dayStartIn` on the stored day), so the home page, My territories and the reminder agree on it.
 */
export function loanStatus(lateDate: Date, now: Date, timeZone: string): TerritoryStatus {
  const left = daysBetween(dayOf(now, timeZone), dayOf(lateDate, timeZone))
  if (left <= 0) return 'overdue'
  if (left <= DAYS_BEFORE_DUE) return 'due-soon'
  return 'on-time'
}
