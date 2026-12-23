// The person's answers to the workbook proposal, and what they say on the wire. Client-safe.

import type { WorkbookDecisions, WorkbookProposalView } from './workbook-planning.type'

/** The answers to the proposal: each removal kept or removed, and where each unplaced part goes (`null`: left out). */
export interface WorkbookAnswers {
  removals: Record<number, 'keep' | 'remove'>
  place: Record<string, number | null>
}

/** The answers as the server takes them, with the fingerprint of the proposal they were given on. */
export function decisionsOf(answers: WorkbookAnswers, fingerprint: string): WorkbookDecisions {
  return {
    fingerprint,
    keep: Object.entries(answers.removals)
      .filter(([, answer]) => answer === 'keep')
      .map(([id]) => Number(id)),
    place: answers.place,
  }
}

/**
 * Whether « Validate the changes » asks first: only on a published programme the proposal changes. A proposal that
 * changes nothing is validated straight away (it only marks the programme as filled).
 */
export function confirmsBeforeValidating(proposal: WorkbookProposalView): boolean {
  const changesNothing =
    Object.keys(proposal.items).length === 0 && proposal.added.length === 0 && proposal.unplaced.length === 0
  return proposal.published && !changesNothing
}

/**
 * Who will be told their part is cancelled or changed: on a published programme, the members of the parts that go or
 * change type. External speakers are never told; a removal the person keeps tells nobody.
 */
export function peopleTold(proposal: WorkbookProposalView, answers: WorkbookAnswers): string[] {
  if (!proposal.published) return []
  const names = Object.entries(proposal.items).flatMap(([id, change]) => {
    if (change.change === 'retype') return change.told
    if (change.change !== 'remove') return []
    return !change.needsDecision || answers.removals[Number(id)] === 'remove' ? change.told : []
  })
  return [...new Set(names)]
}
