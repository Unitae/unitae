// The programme as the workbook's proposal would leave it, row by row, for « Modifier le planning » to draw before
// anything is saved: each part with its change, and the added parts right after the part they follow. Pure.

import type { WorkbookAddedPart, WorkbookItemChange, WorkbookProposalView } from './workbook-planning.type'

/** What a part of the programme needs to be placed in the proposal. */
export interface ProposalRowPart {
  id: number
  name: string
  section: string
  track: string
  trackOrder: number | null
  order: number
  durationMin: number | null
  presetId: number | null
}

interface RowBase {
  key: string
  section: string
  track: string
  trackOrder: number | null
  /** The duration it will have: the proposal's, or the part's own when unchanged. */
  durationMin: number | null
}

export type ProposalRow<T extends ProposalRowPart> =
  | (RowBase & { source: 'part'; part: T; change: WorkbookItemChange | null })
  | (RowBase & { source: 'added'; added: WorkbookAddedPart })

function durationAfter(part: ProposalRowPart, change: WorkbookItemChange | null): number | null {
  if (change == null) return part.durationMin
  // A part the proposal removes counts for nothing in its section's total.
  if (change.change === 'remove') return null
  return change.durationMin
}

/** The added parts that follow `itemId`: the first names it, the next ones follow each other. */
function addedAfter(itemId: number, added: WorkbookAddedPart[]): WorkbookAddedPart[] {
  const start = added.findIndex(part => part.afterItemId === itemId)
  if (start === -1) return []
  const chain = [added[start] as WorkbookAddedPart]
  for (const next of added.slice(start + 1)) {
    if (next.afterItemId != null) break
    chain.push(next)
  }
  return chain
}

export function proposalRows<T extends ProposalRowPart>(parts: T[], proposal: WorkbookProposalView): ProposalRow<T>[] {
  const rows: ProposalRow<T>[] = []
  for (const part of [...parts].sort((a, b) => a.order - b.order || a.id - b.id)) {
    const change = proposal.items[part.id] ?? null
    const place = { section: part.section, track: part.track, trackOrder: part.trackOrder }
    rows.push({
      key: `part-${part.id}`,
      source: 'part',
      part,
      change,
      durationMin: durationAfter(part, change),
      ...place,
    })
    for (const added of addedAfter(part.id, proposal.added)) {
      rows.push({ key: added.key, source: 'added', added, durationMin: added.durationMin, ...place })
    }
  }
  return rows
}

/** Whether the person has answered everything the proposal asks: every unplaced part placed or left out. */
export function proposalAnswered(proposal: WorkbookProposalView, place: Record<string, number | null | undefined>) {
  return proposal.unplaced.every(part => place[part.key] !== undefined)
}

/** The removals that ask first: a removed part someone is assigned to. */
export function removalsToDecide(proposal: WorkbookProposalView): number[] {
  return Object.entries(proposal.items)
    .filter(([, change]) => change.change === 'remove' && change.needsDecision)
    .map(([id]) => Number(id))
}
