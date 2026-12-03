import type { EventsListPlan } from '~/features/display-board/model/events-list-sheet'

interface Shown {
  type: string
  events?: { restricted?: boolean }[]
  plan?: EventsListPlan
}

/**
 * A document as it prints: the events for everyone only (D80), which its PDF reads from the database. From the data of a
 * reader's screen, which may hold events for them.
 */
export function forEveryone<D extends Shown>(data: D): D {
  if (data.events != null) return { ...data, events: data.events.filter(event => event.restricted !== true) }
  if (data.plan == null) return data
  const groups = data.plan.groups
    .map(group => ({ ...group, entries: group.entries.filter(entry => entry.restricted !== true) }))
    .filter(group => group.entries.length > 0)
  return { ...data, plan: { ...data.plan, groups } }
}
