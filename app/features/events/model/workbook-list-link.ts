// The programmes list's workbook link on a midweek meeting's row: what the reader is offered for the programme of its
// week. Decided from what the list already loads, so the row and its test read the same conditions.

/** `fill`: « Remplir avec le cahier », on hover. `validate`: « Cahier à valider », always visible (the type proposes it). */
export type WorkbookListLink = 'none' | 'fill' | 'validate'

export interface WorkbookListLinkFacts {
  /** The event is a midweek meeting (the same detection as the planning page). */
  midweek: boolean
  /** A kept workbook holds the meeting's week. */
  covered: boolean
  /** Its event type proposes the workbook on creation (EventTemplate.proposesWorkbook). */
  proposesWorkbook: boolean
  /** The meeting's programme schedule; null when it has none. */
  programme: { filled: boolean; mayFill: boolean } | null
}

/**
 * The link on a row, when all hold: a midweek meeting, a programme schedule the reader may fill, a kept workbook
 * covering its week, and a programme not yet filled from the workbook (its marker is null). Then « Cahier à valider »
 * when its type proposes the workbook, « Remplir avec le cahier » otherwise. Nothing is applied by either: the
 * proposal is only asked for.
 */
export function workbookListLinkOf(facts: WorkbookListLinkFacts): WorkbookListLink {
  const { midweek, covered, proposesWorkbook, programme } = facts
  if (!midweek || !covered || programme == null) return 'none'
  if (programme.filled || !programme.mayFill) return 'none'
  return proposesWorkbook ? 'validate' : 'fill'
}
