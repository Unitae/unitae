// The programmes list's workbook link on a midweek meeting's row: what the reader is offered for the programme of its
// week. Decided from what the list already loads, so the row and its test read the same conditions.

export type WorkbookListLink = 'none' | 'fill'

export interface WorkbookListLinkFacts {
  /** The event is a midweek meeting (the same detection as the planning page). */
  midweek: boolean
  /** A kept workbook holds the meeting's week. */
  covered: boolean
  /** The meeting's programme schedule; null when it has none. */
  programme: { filled: boolean; mayFill: boolean } | null
}

/**
 * « Remplir avec le cahier » on a row, when all hold: a midweek meeting, a programme schedule the reader may fill, a
 * kept workbook covering its week, and a programme not yet filled from the workbook (its marker is null).
 */
export function workbookListLinkOf(facts: WorkbookListLinkFacts): WorkbookListLink {
  const { midweek, covered, programme } = facts
  if (!midweek || !covered || programme == null) return 'none'
  if (programme.filled || !programme.mayFill) return 'none'
  return 'fill'
}
