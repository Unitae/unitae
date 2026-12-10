import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import type { WorkbookPart } from '~/features/events/model/workbook.type'
import type { WorkbookDecisions } from '~/features/events/model/workbook-planning.type'
import { copySourceOf } from '~/features/events/model/workbook-planning-view'
import { slotOfPart, WORKBOOK_KIND_PRESET } from '~/features/events/model/workbook-proposal'
import type { ProposalTypeRef, WorkbookSlot } from '~/features/events/model/workbook-proposal.type'
import { reorderPartAssignments } from '~/features/events/server/event-parts.server'
import { getEventProgramme } from '~/features/events/server/event-programme.queries'
import { localeOf } from '~/features/events/server/publication-notices.server'
import {
  type ApplyContext,
  addItem,
  fillItem,
  markWorkbookFilled,
  removeItem,
  retypeItem,
  typeTemplatePart,
} from '~/features/events/server/workbook-apply-writes.server'
import { isMidweekEvent, planWorkbook, type WorkbookPlan } from '~/features/events/server/workbook-planning.server'
import {
  type PresetRow,
  type ProgrammeItem,
  storedSlotChoices,
} from '~/features/events/server/workbook-programme.queries'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { setSetting } from '~/shared/domain/settings.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { CongregationSettingKey } from '~/shared/types/congregation-setting-key'

// "Validate the changes": the workbook proposal applied to one midweek programme. The proposal is recomputed from
// the database, then checked against the person's decisions; a decision that no longer covers the programme refuses the
// whole apply, so nothing is half written.

export type ApplyOutcome =
  /** Written: how many of each change, and how many parts were placed. */
  | { outcome: 'applied'; counts: ApplyCounts }
  /** No midweek programme, or no kept workbook covers its week. */
  | { outcome: 'hidden' }
  /** The programme changed since the proposal was seen: the decisions do not cover it. */
  | { outcome: 'stale' }
  /** The decisions cannot be applied as they are: two parts on one item, or a system type the proposal needs is missing. */
  | { outcome: 'invalid' }

/** The advisory lock of the workbook applies, per congregation (the other locks of the events feature are 1_000_000 to 1_000_006). */
const WORKBOOK_APPLY_LOCK = 1_000_007

export interface ApplyCounts {
  fill: number
  retype: number
  add: number
  remove: number
  placed: number
  /** Template parts given the type of a placed part. */
  templateTyped: number
}

export interface ApplyArgs {
  eventId: number
  congregationId: number
  actorId: number
  timezone: string
  decisions: WorkbookDecisions
}

/** Whether the decisions answer the proposal as it is now. */
function coverage(plan: WorkbookPlan, decisions: WorkbookDecisions): 'ok' | 'stale' | 'invalid' {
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
function presetOf(presets: readonly PresetRow[], ref: ProposalTypeRef): PresetRow | undefined {
  return ref.presetKey != null
    ? presets.find(preset => preset.isSystem && preset.key === ref.presetKey)
    : presets.find(preset => preset.id === ref.presetId)
}

/**
 * Every type and anchor the proposal names exists, before anything is written: the types of the changes and the system
 * types the unplaced parts would take.
 */
function resolvable(plan: WorkbookPlan): boolean {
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
    entry => presetOf(plan.presets, { presetKey: WORKBOOK_KIND_PRESET[entry.part.kind], presetId: null }) != null,
  )
}

/** What one apply writes with: the planned state, the decisions and the context of the writes. */
interface Run {
  db: TransactionClient
  ctx: ApplyContext
  plan: WorkbookPlan
  decisions: WorkbookDecisions
  items: Map<number, ProgrammeItem>
  counts: ApplyCounts
  /** The parts the proposal adds, by their index in the changes, once written. */
  addedIds: number[]
  removedIds: number[]
  /** The items whose people were taken off in this apply: taken off once, however many changes name them. */
  cleared: Set<number>
}

function itemOf(run: Run, id: number): ProgrammeItem {
  const item = run.items.get(id)
  if (item == null) throw new Error(`workbook apply: item ${id} vanished`)
  return item
}

function systemTypeOf(run: Run, ref: ProposalTypeRef): PresetRow {
  const preset = presetOf(run.plan.presets, ref)
  if (preset == null) throw new Error('workbook apply: type vanished')
  return preset
}

async function applyFills(run: Run): Promise<void> {
  for (const change of run.plan.proposal.changes) {
    if (change.kind !== 'fill') continue
    await fillItem(run.db, run.ctx.congregationId, change.itemId, change.topic, change.durationMin)
    run.counts.fill++
  }
}

async function applyRetypes(run: Run): Promise<void> {
  for (const change of run.plan.proposal.changes) {
    if (change.kind !== 'retype') continue
    await retypeItem(run.ctx, itemOf(run, change.itemId), systemTypeOf(run, change.to), { clearPeople: true })
    run.cleared.add(change.itemId)
    run.counts.retype++
  }
}

async function applyRemovals(run: Run): Promise<void> {
  const kept = new Set(run.decisions.keep)
  for (const change of run.plan.proposal.changes) {
    if (change.kind !== 'remove' || kept.has(change.itemId)) continue
    await removeItem(run.ctx, itemOf(run, change.itemId))
    run.removedIds.push(change.itemId)
    run.counts.remove++
  }
}

/** The added parts, in the order of the proposal: a chained add follows the part added before it. */
async function applyAdds(run: Run): Promise<void> {
  const changes = run.plan.proposal.changes
  for (const [index, change] of changes.entries()) {
    if (change.kind !== 'add') continue
    const root = itemOf(run, copySourceOf(changes, change.after) ?? -1)
    run.addedIds[index] = await addItem(run.ctx, root, {
      name: change.name,
      topic: change.topic,
      durationMin: change.durationMin,
      preset: systemTypeOf(run, change.type),
      order: root.order,
    })
    run.counts.add++
  }
}

/**
 * One part the person placed on an item. An untyped item takes the part's type, and keeps its people. A custom one with
 * a slot for the part keeps its type, its slot saved (returned). A custom one with no slot for the part takes the part's
 * system type and its people are taken off (told on a published programme), as the proposal said it would: the people
 * go once per apply, even when a retype of the proposal already took them off the same item.
 */
async function placeOne(run: Run, part: WorkbookPart, target: number) {
  const item = itemOf(run, target)
  const system = systemTypeOf(run, { presetKey: WORKBOOK_KIND_PRESET[part.kind], presetId: null })
  const slot = slotOfPart(part)
  let saved: { slot: WorkbookSlot; presetId: number } | null = null
  if (item.presetId == null) {
    await retypeItem(run.ctx, item, system, { clearPeople: false })
    run.counts.templateTyped += await typeTemplatePart(run.ctx, item.templateItemId, system)
  } else if (slot != null) {
    saved = { slot, presetId: item.presetId }
  } else {
    // The people go once: a retype the proposal already made of this item took them off (and told them) already.
    await retypeItem(run.ctx, item, system, { clearPeople: !run.cleared.has(target) })
    run.cleared.add(target)
  }
  await fillItem(run.db, run.ctx.congregationId, target, part.title, part.minutes)
  run.counts.placed++
  return saved
}

async function applyPlacements(run: Run): Promise<void> {
  const choices = { ...run.plan.choices }
  let changed = false
  for (const [key, target] of Object.entries(run.decisions.place)) {
    if (target == null) continue
    const entry = run.plan.proposal.unplaced.find(each => `part-${each.part.number}` === key)
    if (entry == null) throw new Error('workbook apply: unplaced part vanished')
    const saved = await placeOne(run, entry.part, target)
    if (saved != null) {
      choices[saved.slot] = saved.presetId
      changed = true
    }
  }
  if (changed) {
    await setSetting(
      run.db,
      CongregationSettingKey.WorkbookSlotChoices,
      storedSlotChoices(choices, run.plan.presets),
      run.ctx.congregationId,
    )
  }
}

/** The programme's order: as it stands, without the parts removed, each added part after its anchor. */
async function applyOrder(run: Run): Promise<void> {
  if (run.addedIds.length === 0 && run.removedIds.length === 0) return
  const order = run.plan.items.filter(item => !run.removedIds.includes(item.id)).map(item => item.id)
  for (const [index, change] of run.plan.proposal.changes.entries()) {
    if (change.kind !== 'add') continue
    const anchor = 'itemId' in change.after ? change.after.itemId : run.addedIds[change.after.addIndex]
    const at = order.indexOf(anchor)
    // Thrown rather than returned: the whole apply rolls back with it, so nothing half written stays.
    if (at < 0) throw new Error('workbook apply: anchor of an added part is not in the programme')
    order.splice(at + 1, 0, run.addedIds[index])
  }
  const reordered = await reorderPartAssignments(run.db, run.ctx.congregationId, run.ctx.event.id, order)
  if (!reordered) throw new Error('workbook apply: the programme order was refused')
}

/** Writes the proposal with the decisions, in the caller's transaction, then audits it. */
async function writeAll(
  db: TransactionClient,
  plan: WorkbookPlan,
  decisions: WorkbookDecisions,
  args: ApplyArgs & { locale: string; schedule: { id: number; status: string }; event: ApplyContext['event'] },
): Promise<ApplyOutcome> {
  const { congregationId, actorId, timezone, locale, event } = args
  const ctx: ApplyContext = {
    db,
    congregationId,
    actorId,
    event,
    published: args.schedule.status === ScheduleStatus.Published,
    locale,
    timezone,
  }
  const run: Run = {
    db,
    ctx,
    plan,
    decisions,
    items: new Map(plan.items.map(item => [item.id, item])),
    counts: { fill: 0, retype: 0, add: 0, remove: 0, placed: 0, templateTyped: 0 },
    addedIds: [],
    removedIds: [],
    cleared: new Set(),
  }
  await applyFills(run)
  await applyRetypes(run)
  await applyRemovals(run)
  await applyAdds(run)
  await applyPlacements(run)
  await applyOrder(run)
  await markWorkbookFilled(db, congregationId, args.schedule.id)

  audit({
    action: AuditAction.WorkbookApplied,
    congregationId,
    actorId,
    entityType: 'Schedule',
    entityId: args.schedule.id,
    metadata: { issue: plan.weekRef.issue, weekStart: plan.weekRef.start, ...run.counts },
  })
  return { outcome: 'applied', counts: run.counts }
}

/**
 * Applies the workbook proposal of the event's midweek programme with the person's decisions. Recomputed here: what the
 * page showed is not trusted, and a stale decision refuses the apply instead of being read as consent.
 */
export async function applyWorkbookProposal(db: TransactionClient, args: ApplyArgs): Promise<ApplyOutcome> {
  const { eventId, congregationId, timezone, decisions } = args
  // Two applies (or an apply and a reorder) of one congregation run one after the other: the plan is read under the
  // lock, so the second one sees what the first wrote and refuses a stale proposal.
  await db.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1, $2)', WORKBOOK_APPLY_LOCK, congregationId)
  const event = await getEventProgramme(db, eventId, congregationId)
  if (event == null || !isMidweekEvent(event)) return { outcome: 'hidden' }
  const schedule = event.schedules.find(each => each.kind === ScheduleKind.Programme)
  if (schedule == null) return { outcome: 'hidden' }

  const locale = await localeOf(db, congregationId)
  const plan = await planWorkbook(db, { event, schedule, congregationId, timezone, locale })
  if (plan == null) return { outcome: 'hidden' }
  if (!resolvable(plan)) return { outcome: 'invalid' }
  const covered = coverage(plan, decisions)
  if (covered !== 'ok') return { outcome: covered }

  return writeAll(db, plan, decisions, {
    ...args,
    locale,
    schedule: { id: schedule.id, status: schedule.status },
    event: { id: event.id, name: event.name, startDate: event.startDate, templateId: event.templateId },
  })
}
