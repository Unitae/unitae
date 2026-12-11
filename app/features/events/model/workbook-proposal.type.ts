// Types of the proposal that pre-fills a midweek programme from one workbook week. Client-safe.

import type { PartPresetKey } from './part-preset.type'
import type { WorkbookPart } from './workbook.type'

/** The kinds a proposal places: every kind but the chairman's talk, which no region takes, so no proposal targets it. */
export type ProposedPartKind = Exclude<WorkbookPart['kind'], 'chairman-talk'>

/** A workbook part a proposal can place: its kind is one a region takes. */
export type ProposedWorkbookPart = WorkbookPart & { kind: ProposedPartKind }

/**
 * The places of the workbook a congregation can map to one of its own part types. A mapped custom type counts as
 * that slot's type when matching, and receives the slot's workbook parts.
 */
export const WORKBOOK_SLOTS = ['treasures-talk', 'gems', 'bible-reading', 'ministry', 'living', 'study'] as const
export type WorkbookSlot = (typeof WORKBOOK_SLOTS)[number]

/** The custom part type (a preset id) the congregation mapped to each slot, if any. */
export type WorkbookSlotChoices = Partial<Record<WorkbookSlot, number>>

export interface ProposalPerson {
  memberId: number
  roomName: string | null
}

/**
 * The part of an item the proposal reads. The caller maps its rows to this. `section` is never used for matching: it only
 * decides whether an untyped item may receive a part the person places (one outside every section, such as a song, may
 * not: the workbook fills assignments only). `presetKey` is set only for a system type; a custom type has `presetKey:
 * null` and its `presetId`; an untyped item has both null.
 */
export interface ProposalItem {
  id: number
  name: string
  order: number
  section: string | null
  durationMin: number | null
  topic: string | null
  presetKey: PartPresetKey | null
  presetId: number | null
  people: ProposalPerson[]
  roomIds: number[]
}

/**
 * A part type a change asks for. A system type sets `presetKey` and leaves `presetId` null (the caller resolves the
 * row); a custom type sets `presetId` and leaves `presetKey` null.
 */
export interface ProposalTypeRef {
  presetKey: PartPresetKey | null
  presetId: number | null
}

/** An item named by its id, or by the index in `changes` of an `add` change (for chained additions). */
export type ProposalItemRef = { itemId: number } | { addIndex: number }

export type WorkbookChange =
  | { kind: 'fill'; itemId: number; topic: string; durationMin: number }
  | { kind: 'retype'; itemId: number; from: ProposalTypeRef; to: ProposalTypeRef; people: ProposalPerson[] }
  | {
      kind: 'add'
      /** The item copied (its rooms and allowed roles are the caller's to copy) and the one the new item follows. */
      after: ProposalItemRef
      name: string
      type: ProposalTypeRef
      topic: string
      durationMin: number
    }
  | { kind: 'remove'; itemId: number; people: ProposalPerson[]; needsDecision: boolean }

export interface UnplacedCandidate {
  itemId: number
  name: string
}

export interface UnplacedPart {
  part: ProposedWorkbookPart
  candidates: UnplacedCandidate[]
}

export interface WorkbookProposalSummary {
  fill: number
  retype: number
  add: number
  remove: number
  unplaced: number
}

export interface WorkbookProposal {
  changes: WorkbookChange[]
  unplaced: UnplacedPart[]
  noTypedParts: boolean
  summary: WorkbookProposalSummary
}
