import type { EventsListPlan } from '~/features/display-board/model/events-list-sheet'
import type { TablePlan } from '~/features/display-board/model/table-sheet'
import type { WeekPlan } from '~/features/display-board/model/week-agenda'

interface Shown {
  type: string
  events?: { restricted?: boolean }[]
  plan?: EventsListPlan | TablePlan | WeekPlan
}

/**
 * A document as it prints: the events for everyone only (D80), which its PDF reads from the database. From the data of a
 * reader's screen, which may hold events for them.
 */
export function forEveryone<D extends Shown>(data: D): D {
  if (data.events != null) return { ...data, events: data.events.filter(event => event.restricted !== true) }
  if (data.plan == null) return data
  if ('rows' in data.plan) {
    return { ...data, plan: { ...data.plan, rows: data.plan.rows.filter(row => !row.restricted) } }
  }
  // The « Agenda hebdomadaire » has no event to take out: its reader's view is already what paper shows, with the marks.
  if (!('groups' in data.plan)) return data
  const groups = data.plan.groups
    .map(group => ({ ...group, entries: group.entries.filter(entry => entry.restricted !== true) }))
    .filter(group => group.entries.length > 0)
  return { ...data, plan: { ...data.plan, groups } }
}
