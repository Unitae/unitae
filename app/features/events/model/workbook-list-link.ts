// The programmes list's workbook link on a midweek meeting's row: what the reader is offered for the programme of its
// week. Decided from what the list already loads, so the row and its test read the same conditions.

/** `fill`: "Fill from the workbook", on hover. `validate`: "Workbook to validate", always visible (the type proposes it). */
export type WorkbookListLink = 'none' | 'fill' | 'validate'

export interface WorkbookListLinkFacts {
  /** The event is a midweek meeting (the same detection as the planning page). */
  midweek: boolean
  /** A kept workbook holds the meeting's week. */
  covered: boolean
  /** Its event type proposes the workbook on creation (EventTemplate.proposesWorkbook). */
  proposesWorkbook: boolean
  /** The meeting's programme schedule; null when it has none. */
  programme: { filled: boolean; mayChange: boolean } | null
}

/**
 * The link on a row, when all hold: a midweek meeting, a program schedule the reader may change (Manage, or its
 * template's responsible; Assign alone does not), a kept workbook covering its week, and a program not yet filled from
 * the workbook (its marker is null). Then "Workbook to validate" when its type proposes the workbook, "Fill from the
 * workbook" otherwise. Nothing is applied by either: the proposal is only asked for.
 */
export function workbookListLinkOf(facts: WorkbookListLinkFacts): WorkbookListLink {
  const { midweek, covered, proposesWorkbook, programme } = facts
  if (!midweek || !covered || programme == null) return 'none'
  if (programme.filled || !programme.mayChange) return 'none'
  return proposesWorkbook ? 'validate' : 'fill'
}
