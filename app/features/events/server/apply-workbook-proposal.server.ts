import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import type { WorkbookDecisions } from '~/features/events/model/workbook-planning.type'
import { copySourceOf } from '~/features/events/model/workbook-planning-view'
import { slotOfPart, WORKBOOK_KIND_PRESET } from '~/features/events/model/workbook-proposal'
import type {
  ProposalTypeRef,
  ProposedWorkbookPart,
  WorkbookSlot,
} from '~/features/events/model/workbook-proposal.type'
import { reorderPartAssignments } from '~/features/events/server/event-parts.server'
import { getEventProgramme } from '~/features/events/server/event-programme.queries'
import { localeOf } from '~/features/events/server/publication-notices.server'
import { coverage, presetOf, resolvable } from '~/features/events/server/workbook-apply-checks'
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
import { ConflictError } from '~/shared/errors/app-error.server'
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

/**
 * The programme changed between the plan's read and the order's write (a part was deleted or moved meanwhile). Thrown
 * inside the apply's transaction, so the caller's transaction rolls back what was written; the caller answers it as a
 * stale proposal (the route catches it outside its transaction).
 */
export class WorkbookProposalChangedError extends ConflictError {
  constructor() {
    super('the programme changed while its workbook proposal was applied')
  }
}

/** The advisory lock of the workbook applies, per congregation. */
const WORKBOOK_APPLY_LOCK = 1_000_007
/** The lock a reorder of a programme's parts takes (`reorderPartAssignments`), per congregation. */
const PART_ORDER_LOCK = 1_000_003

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
 * One part the person placed on an item; the item always takes its topic and length. A part with a slot is remembered:
 * an untyped item takes the part's type (its template part too), a custom one keeps its type and its slot is saved
 * (returned). A part with no slot of its own (a ministry discussion) changes no type and takes nobody off: typed as a
 * talk, the item would be read as a Christian-life talk by the next proposal, which would then move a topic onto it
 * and remove the real one. Such a part is asked again on the next proposal.
 */
async function placeOne(run: Run, part: ProposedWorkbookPart, target: number) {
  const item = itemOf(run, target)
  const slot = slotOfPart(part)
  let saved: { slot: WorkbookSlot; presetId: number } | null = null
  if (slot != null && item.presetId == null) {
    const system = systemTypeOf(run, { presetKey: WORKBOOK_KIND_PRESET[part.kind], presetId: null })
    await retypeItem(run.ctx, item, system, { clearPeople: false })
    run.counts.templateTyped += await typeTemplatePart(run.ctx, item.templateItemId, system)
  } else if (slot != null && item.presetId != null) {
    saved = { slot, presetId: item.presetId }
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

/**
 * The programme's order: as it stands, without the parts removed, each added part after its anchor. An anchor or the
 * reorder refused because the programme changed since the plan was read: the apply is refused (nothing is kept).
 */
async function applyOrder(run: Run): Promise<void> {
  if (run.addedIds.length === 0 && run.removedIds.length === 0) return
  const order = run.plan.items.filter(item => !run.removedIds.includes(item.id)).map(item => item.id)
  for (const [index, change] of run.plan.proposal.changes.entries()) {
    if (change.kind !== 'add') continue
    const anchor = 'itemId' in change.after ? change.after.itemId : run.addedIds[change.after.addIndex]
    const at = order.indexOf(anchor)
    if (at < 0) throw new WorkbookProposalChangedError()
    order.splice(at + 1, 0, run.addedIds[index])
  }
  const reordered = await reorderPartAssignments(run.db, run.ctx.congregationId, run.ctx.event.id, order)
  if (!reordered) throw new WorkbookProposalChangedError()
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
 * page showed is not trusted, and a stale decision refuses the apply instead of being read as consent. Throws
 * WorkbookProposalChangedError when the programme changes under the apply: the caller's transaction then rolls back.
 */
export async function applyWorkbookProposal(db: TransactionClient, args: ApplyArgs): Promise<ApplyOutcome> {
  const { eventId, congregationId, timezone, decisions } = args
  // Applies of one congregation run one after the other, and so do reorders of its parts: the plan is read under both
  // locks, so a reorder made meanwhile waits for this apply, and the next apply sees what this one wrote.
  await db.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1, $2)', WORKBOOK_APPLY_LOCK, congregationId)
  await db.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1, $2)', PART_ORDER_LOCK, congregationId)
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
