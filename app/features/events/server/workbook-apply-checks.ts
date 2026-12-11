import type { WorkbookDecisions } from '~/features/events/model/workbook-planning.type'
import { copySourceOf } from '~/features/events/model/workbook-planning-view'
import { slotOfPart, WORKBOOK_KIND_PRESET } from '~/features/events/model/workbook-proposal'
import type { ProposalTypeRef } from '~/features/events/model/workbook-proposal.type'
import type { WorkbookPlan } from './workbook-planning.server'
import type { PresetRow } from './workbook-programme.queries'

// The checks an apply makes on the plan before it writes anything. Client-safe: they read the plan and the decisions only.

/** Whether the decisions answer the proposal as it is now. */
export function coverage(plan: WorkbookPlan, decisions: WorkbookDecisions): 'ok' | 'stale' | 'invalid' {
  if (decisions.fingerprint !== plan.view.fingerprint) return 'stale'
  const removes = new Set(plan.proposal.changes.flatMap(change => (change.kind === 'remove' ? [change.itemId] : [])))
  if (decisions.keep.some(id => !removes.has(id))) return 'stale'

  const unplaced = new Map(plan.proposal.unplaced.map(entry => [`part-${entry.part.number}`, entry]))
  if ([...unplaced.keys()].some(key => !(key in decisions.place))) return 'stale'
  const receiving = new Set<number>()
  for (const [key, target] of Object.entries(decisions.place)) {
    const entry = unplaced.get(key)
    if (entry == null) return 'stale'
    if (target == null) continue
    if (!entry.candidates.some(candidate => candidate.itemId === target)) return 'stale'
    if (receiving.has(target)) return 'invalid'
    receiving.add(target)
  }
  return 'ok'
}

/** The part type a reference names, when the congregation has it (a system type by its key, a custom one by its id). */
export function presetOf(presets: readonly PresetRow[], ref: ProposalTypeRef): PresetRow | undefined {
  return ref.presetKey != null
    ? presets.find(preset => preset.isSystem && preset.key === ref.presetKey)
    : presets.find(preset => preset.id === ref.presetId)
}

/**
 * Every type and anchor the proposal names exists, before anything is written: the types of the changes, and the
 * system types the unplaced parts with a slot would take (a part with no slot never takes a type).
 */
export function resolvable(plan: Pick<WorkbookPlan, 'items' | 'presets' | 'proposal'>): boolean {
  const items = new Set(plan.items.map(item => item.id))
  const changes = plan.proposal.changes
  for (const change of changes) {
    if (change.kind === 'retype' && presetOf(plan.presets, change.to) == null) return false
    if (change.kind === 'add') {
      const root = copySourceOf(changes, change.after)
      if (root == null || !items.has(root) || presetOf(plan.presets, change.type) == null) return false
    }
  }
  return plan.proposal.unplaced.every(
    entry =>
      slotOfPart(entry.part) == null ||
      presetOf(plan.presets, { presetKey: WORKBOOK_KIND_PRESET[entry.part.kind], presetId: null }) != null,
  )
}
