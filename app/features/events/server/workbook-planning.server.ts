import { AttendanceKind, parseAttendanceKind } from '~/features/events/model/attendance-kind.type'
import type { PartPresetKey } from '~/features/events/model/part-preset.type'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import type { WorkbookWeek } from '~/features/events/model/workbook.type'
import type {
  WorkbookPanelState,
  WorkbookProposalView,
  WorkbookWeekRef,
} from '~/features/events/model/workbook-planning.type'
import { proposalViewOf, type ViewFacts } from '~/features/events/model/workbook-planning-view'
import { proposeFromWorkbook } from '~/features/events/model/workbook-proposal'
import type {
  ProposalItem,
  ProposalTypeRef,
  WorkbookProposal,
  WorkbookSlotChoices,
} from '~/features/events/model/workbook-proposal.type'
import { canFillSchedule } from '~/features/events/server/schedule-rights.server'
import {
  findWorkbookWeek,
  isUnreadWorkbookWeek,
  listKeptIssueWeekStarts,
} from '~/features/events/server/workbook.queries'
import {
  type PresetRow,
  type ProgrammeItem,
  readPresets,
  readProgrammeItems,
  readSlotChoices,
} from '~/features/events/server/workbook-programme.queries'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { Permission } from '~/shared/types/permission'
import { dayOf, mondayOf } from '~/shared/utils/calendar-day'

// « Modifier le planning » on a midweek programme: what the workbook says of the meeting's week, and the proposal that
// would pre-fill the programme with it. Shared by the editor's loader and by the apply, which recomputes the proposal
// rather than trusting what the page drew.

/** The event fields the workbook needs: its start, its kind (with the attendance kind) and its template. */
export interface WorkbookEvent {
  id: number
  startDate: Date
  templateId: number | null
  template: { attendanceKind: string } | null
}

export function isMidweekEvent(event: { template: { attendanceKind: string } | null }): boolean {
  return parseAttendanceKind(event.template?.attendanceKind ?? '') === AttendanceKind.Midweek
}

/** The Monday of the week the meeting falls in, in the congregation's time zone, `YYYY-MM-DD`. */
export function workbookWeekStartOf(startDate: Date, timezone: string): string {
  return mondayOf(dayOf(startDate, timezone))
}

/** An item as the proposal engine reads it: a system type by its key, a custom one by its id, the rest untyped. */
export function toProposalItem(item: ProgrammeItem): ProposalItem {
  return {
    id: item.id,
    name: item.name,
    order: item.order,
    section: item.section || null,
    durationMin: item.durationMin,
    topic: item.topic || null,
    presetKey: item.presetIsSystem && item.presetKey != null ? (item.presetKey as PartPresetKey) : null,
    presetId: item.presetIsSystem ? null : item.presetId,
    people: item.people,
    roomIds: item.roomIds,
  }
}

export interface WorkbookPlan {
  week: WorkbookWeek
  weekRef: WorkbookWeekRef
  proposal: WorkbookProposal
  items: ProgrammeItem[]
  presets: PresetRow[]
  choices: WorkbookSlotChoices
  view: WorkbookProposalView
}

interface PlanArgs {
  event: WorkbookEvent
  schedule: { id: number; status: string }
  congregationId: number
  timezone: string
  /** The congregation's locale (`fr`, `en`, `pt-PT`): the part types' names. */
  locale: string
}

/**
 * The proposal for the meeting's week, when a kept workbook covers it; null otherwise. Recomputed from the database on
 * every call: nothing the page sent is trusted.
 */
export async function planWorkbook(db: TransactionClient, args: PlanArgs): Promise<WorkbookPlan | null> {
  const { event, schedule, congregationId, timezone, locale } = args
  const start = workbookWeekStartOf(event.startDate, timezone)
  const found = await findWorkbookWeek(db, start)
  if (found == null) return null

  const items = await readProgrammeItems(db, schedule.id, event.id, congregationId)
  const presets = await readPresets(db, congregationId, locale)
  const choices = await readSlotChoices(db, congregationId, presets)
  const proposal = proposeFromWorkbook(items.map(toProposalItem), found.week, choices)

  const facts = new Map<number, ViewFacts>(
    items.map(item => [
      item.id,
      {
        id: item.id,
        name: item.name,
        durationMin: item.durationMin,
        topic: item.topic,
        typeName: item.presetId == null ? null : (presets.find(preset => preset.id === item.presetId)?.name ?? null),
        roomCount: item.rooms.length,
      },
    ]),
  )
  const names = new Map(items.flatMap(item => [...item.nameOf]))
  const weekRef: WorkbookWeekRef = { start, reading: found.week.reading, issue: found.issue }
  const view = proposalViewOf({
    week: weekRef,
    published: schedule.status === 'published',
    proposal,
    facts,
    typeName: ref => typeNameOf(presets, ref),
    nameOf: person => names.get(person.memberId) ?? '—',
  })
  return { week: found.week, weekRef, proposal, items, presets, choices, view }
}

/** The name of a type a change asks for: a system one by its key, a custom one by its id. */
export function typeNameOf(presets: readonly PresetRow[], ref: ProposalTypeRef): string {
  const preset =
    ref.presetKey != null
      ? presets.find(candidate => candidate.isSystem && candidate.key === ref.presetKey)
      : presets.find(candidate => candidate.id === ref.presetId)
  return preset?.name ?? ''
}

/**
 * Whether the meeting's week is covered: `available` when a kept workbook holds it, readable (a readable copy beats an
 * unread one); `unread` when a kept issue lists it as one its read could not make out; `no-week` when a kept issue
 * spans dates on both sides of it without holding it (the Memorial week); `not-covered` when workbooks are kept but
 * none covers it, with the last week they hold; `none` when none is kept.
 */
export async function workbookStatusOf(
  db: TransactionClient,
  start: string,
): Promise<
  | { status: 'available'; week: WorkbookWeekRef }
  | { status: 'unread' }
  | { status: 'no-week' }
  | { status: 'not-covered'; lastWeek: string | null }
  | { status: 'none' }
> {
  const found = await findWorkbookWeek(db, start)
  if (found != null) return { status: 'available', week: { start, reading: found.week.reading, issue: found.issue } }
  if (await isUnreadWorkbookWeek(db, start)) return { status: 'unread' }
  const issues = await listKeptIssueWeekStarts(db)
  if (issues.length === 0) return { status: 'none' }
  const spansWithout = issues.some(
    issue => issue.starts.some(each => each < start) && issue.starts.some(each => each > start),
  )
  if (spansWithout) return { status: 'no-week' }
  const lastWeek =
    issues
      .flatMap(issue => issue.starts)
      .sort()
      .at(-1) ?? null
  return { status: 'not-covered', lastWeek }
}

interface PanelArgs {
  event: WorkbookEvent
  /** The schedule being edited; none (the event's own fields) shows nothing of the workbook. */
  schedule: { id: number; kind: string; status: string } | null
  congregationId: number
  timezone: string
  locale: string
  userId: number
  can: (permission: Permission) => boolean
  /** The loader's request asks for the proposal (`?cahier=1`). */
  proposing: boolean
}

/**
 * The workbook panel of « Modifier le planning »: hidden unless the schedule is the programme of a midweek meeting and
 * the reader may fill it; then the state of the meeting's week, or the proposal when it is asked for and available.
 */
export async function workbookPanelFor(db: TransactionClient, args: PanelArgs): Promise<WorkbookPanelState> {
  const { event, schedule, congregationId, timezone, locale, userId, can, proposing } = args
  if (schedule == null || schedule.kind !== ScheduleKind.Programme || !isMidweekEvent(event))
    return { status: 'hidden' }
  const may = await canFillSchedule(
    db,
    can,
    userId,
    { id: event.id, templateId: event.templateId },
    'part',
    congregationId,
    schedule.id,
  )
  if (!may) return { status: 'hidden' }

  const start = workbookWeekStartOf(event.startDate, timezone)
  const status = await workbookStatusOf(db, start)
  if (status.status !== 'available' || !proposing) return status
  const plan = await planWorkbook(db, { event, schedule, congregationId, timezone, locale })
  return plan == null ? status : { status: 'proposed', proposal: plan.view }
}
