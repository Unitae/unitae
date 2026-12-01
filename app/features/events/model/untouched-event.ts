import { EventOrigin } from './event-origin.type'

/** What tells whether an event is untouched, as UNTOUCHED_EVENT reads it. */
export interface UntouchedState {
  origin: string
  attendance: unknown
  changedOnce: boolean
  contentChangedAt: Date | null
}

/**
 * An event the recurring-events job created that nobody changed since (spec §5.1a): no attendance, not changed on its
 * own (D21), and nothing it holds changed by a person, which the database records (contentChangedAt). A rename of the
 * event alone goes unseen until 7d-2. Only such an event moves or goes with its kind by itself. The same test as
 * UNTOUCHED_EVENT, for an event already read.
 */
export function isUntouched(event: UntouchedState): boolean {
  return (
    event.origin === EventOrigin.Job && event.attendance == null && !event.changedOnce && event.contentChangedAt == null
  )
}
