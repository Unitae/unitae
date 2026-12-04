import { addDays, daysBetween, isCalendarDay, mondayOf } from '~/shared/utils/calendar-day'

import type { ListPeriod } from './list-period'

/** The events list's quick views (D64): what is ahead, what the reader may prepare, what is over. */
export const LIST_VIEWS = ['upcoming', 'prepare', 'past'] as const
export type ListView = (typeof LIST_VIEWS)[number]

/** « Afficher plus » adds this many weeks. */
export const WEEKS_STEP = 8
/** About a year: seven steps. */
const WEEKS_MAX = 56
/** The longest dates filter, from its first day. */
const LONGEST_DATES = 364

/**
 * The address parameters that change what the page loads, `hasConflicts` (the old address of « À préparer ») among them;
 * the search and the types filter narrow it in the page.
 */
export const WINDOW_PARAMS = ['view', 'hasConflicts', 'weeks', 'from', 'to'] as const

export interface ListWindow {
  view: ListView
  /** How many weeks the view shows, this one included, without a dates filter. */
  weeks: number
  /** The dates filter (« Filtres › Dates »), in place of the weeks; null without one. */
  dates: ListPeriod | null
  /** The days loaded, in the congregation's zone. */
  period: ListPeriod
}

function viewOf(params: URLSearchParams): ListView {
  const view = params.get('view')
  if (view === 'upcoming' || view === 'prepare' || view === 'past') return view
  // The old views and the home page's old link: what they listed is now to prepare.
  if (view === 'drafts' || view === 'review' || params.get('hasConflicts') === 'true') return 'prepare'
  return 'upcoming'
}

function weeksOf(params: URLSearchParams): number {
  const asked = Number(params.get('weeks'))
  if (!Number.isInteger(asked) || asked <= 0) return WEEKS_STEP
  return Math.min(WEEKS_MAX, Math.ceil(asked / WEEKS_STEP) * WEEKS_STEP)
}

/** The dates filter: one end alone spans the weeks shown from it, or up to it; a year at most, never backwards. */
function datesOf(params: URLSearchParams, weeks: number): ListPeriod | null {
  const fromParam = params.get('from')
  const toParam = params.get('to')
  const span = Math.min(weeks * 7 - 1, LONGEST_DATES)
  if (isCalendarDay(fromParam)) {
    const asked = isCalendarDay(toParam) ? toParam : addDays(fromParam, span)
    const latest = addDays(fromParam, LONGEST_DATES)
    const to = daysBetween(fromParam, asked) < 0 ? fromParam : daysBetween(asked, latest) < 0 ? latest : asked
    return { from: fromParam, to }
  }
  return isCalendarDay(toParam) ? { from: addDays(toParam, -span), to: toParam } : null
}

/**
 * What the events list shows (D64, user 2026-12-04): « À venir » and « À préparer » from today to the end of the
 * eighth week, this one included; « Passés » from the Monday seven weeks back to today; « Afficher plus » eight more
 * weeks at a time. A dates filter takes the place of the weeks, and the view still applies within it.
 */
export function listWindow(params: URLSearchParams, today: string): ListWindow {
  const view = viewOf(params)
  const weeks = weeksOf(params)
  const dates = datesOf(params, weeks)
  const monday = mondayOf(today)
  const period =
    dates ??
    (view === 'past'
      ? { from: addDays(monday, -7 * (weeks - 1)), to: today }
      : { from: today, to: addDays(monday, 7 * weeks - 1) })
  return { view, weeks, dates, period }
}

/** The weeks « Afficher plus » asks for, or null once a year is shown. */
export function moreWeeks(weeks: number): number | null {
  return weeks >= WEEKS_MAX ? null : weeks + WEEKS_STEP
}
