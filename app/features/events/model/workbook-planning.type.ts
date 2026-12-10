// What "Edit the schedule" shows about the workbook for its meeting, and what the person sends back when they
// validate the proposal. The server builds the state from the kept workbook and the proposal engine; the page only
// draws it. Client-safe.

/** The workbook week a meeting falls in. */
export interface WorkbookWeekRef {
  /** The week's Monday, `YYYY-MM-DD`. */
  start: string
  reading: string
  /** The issue it comes from, `YYYY-MM`. */
  issue: string
}

/** One part of the programme as the proposal changes it. People are display names. */
export type WorkbookItemChange =
  | { change: 'fill'; topic: string; durationMin: number; previousDurationMin: number | null }
  | {
      change: 'retype'
      topic: string
      durationMin: number
      previousDurationMin: number | null
      fromTypeName: string | null
      toTypeName: string
      /** Removed from the part when the proposal is validated. */
      people: string[]
      /** The members among them: the ones who are told (external speakers never are). */
      told: string[]
    }
  | { change: 'remove'; people: string[]; needsDecision: boolean; told: string[] }

/** A part the proposal adds, right after `afterItemId` (or after the previous added part when it is null). */
export interface WorkbookAddedPart {
  key: string
  afterItemId: number | null
  name: string
  typeName: string
  topic: string
  durationMin: number
  /** The part it copies its rooms and allowed roles from. */
  copiedFromName: string
  roomCount: number
}

/** An item a workbook part may be placed on. Placing a part with no slot on a custom-typed item retypes it. */
export interface WorkbookUnplacedCandidate {
  itemId: number
  name: string
  /** Set when placing the part changes the item's type: the type it takes, and the people taken off it. */
  retype?: {
    toTypeName: string
    /** Everyone taken off the part, external speakers included. */
    people: string[]
    /** The members among them: the ones told, on a published programme. */
    told: string[]
  }
}

/** A workbook part with nowhere to go: the person picks the part that receives it, or leaves it out. */
export interface WorkbookUnplacedPart {
  key: string
  number: number
  title: string
  minutes: number
  candidates: WorkbookUnplacedCandidate[]
}

export interface WorkbookProposalView {
  week: WorkbookWeekRef
  /** The schedule is published: validating asks first, and removed people are told. */
  published: boolean
  /** None of the programme's parts has a type the workbook knows. */
  noTypedParts: boolean
  items: Record<number, WorkbookItemChange>
  added: WorkbookAddedPart[]
  unplaced: WorkbookUnplacedPart[]
  /** People who will be told their part is cancelled, published schedules only. */
  notified: string[]
  /**
   * What the proposal changes, as the server sees it (ids and keys, see `fingerprintOf`). Posted back with the
   * decisions, so a change made meanwhile refuses the apply instead of passing as consent.
   */
  fingerprint: string
}

export type WorkbookPanelState =
  /** Not a midweek programme, or the reader may not fill it: nothing about the workbook. */
  | { status: 'hidden' }
  /** No workbook kept yet: the drop zone. */
  | { status: 'none' }
  /** Workbooks are kept but none covers this meeting: the drop zone, saying where the kept ones stop. */
  | { status: 'not-covered'; lastWeek: string | null }
  /** A kept issue lists this meeting's week as one its read could not make out: the drop zone, for a better read. */
  | { status: 'unread' }
  /** A kept issue spans this meeting but has no programme that week (the Memorial week). */
  | { status: 'no-week' }
  /** A kept workbook covers this meeting: "Fill from the workbook". */
  | { status: 'available'; week: WorkbookWeekRef }
  /** The proposal is open (`?cahier=1`), waiting for "Validate the changes". */
  | { status: 'proposed'; proposal: WorkbookProposalView }

/** The query parameter that opens the proposal on "Edit the schedule". */
export const WORKBOOK_PROPOSAL_PARAM = 'cahier'

/** The person's answers, posted with intent `apply-workbook`. */
export interface WorkbookDecisions {
  /** Items the proposal would remove, with someone assigned, that the person keeps. Others go. */
  keep: number[]
  /** For each unplaced part (by key): the item that receives it, or `null` to leave it out. */
  place: Record<string, number | null>
  /** The fingerprint of the proposal the person saw (WorkbookProposalView.fingerprint). */
  fingerprint: string
}
