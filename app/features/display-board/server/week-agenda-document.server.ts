import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import {
  planWeekAgenda,
  type WeekAudience,
  type WeekEventFact,
  type WeekField,
  type WeekFormat,
  type WeekOccurrence,
  type WeekPlan,
  type WeekRule,
} from '~/features/display-board/model/week-agenda'
import type { WeekHolder } from '~/features/display-board/model/week-agenda-names'
import type { WeekDynamicConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { answersOn, assigneesOn, personOf, type RuleHolder, readRuleAnswers, readRuleAssignees } from '~/features/events'
import { type EventViewer, shownOnSchedules } from '~/features/events/index.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import { addDays, dayOf } from '~/shared/utils/calendar-day'
import { formatDateForInput } from '~/shared/utils/event-time'

// The « Agenda hebdomadaire » data: the repetitions in force today and their changes to come, read from the repetitions
// themselves (never from dated events): their displayed answers, the format, the duties of the chosen schedule with their
// holders, and audiences; the one-time changes from the events linked to them. Published schedules only for what a change
// shows (shownOnSchedules), so a draft never shows.

export interface WeekAgendaReader {
  /** The screen marks the reader's own group; the paper and no-account readers see no mark. */
  screen: boolean
  /** The reader's own publisher group. */
  groupId: number | null
}

export interface WeekAgendaDocument {
  type: typeof DynamicType.Week
  plan: WeekPlan
  kindName: string
  /** Today's local day, the grid's and the changes' reference. */
  today: string
  horizon: 4 | 8
  /** The text block printed under the grid. */
  text: string
  /** Whether the reader may fill the open tasks (the screen says « À pourvoir » to them only). */
  canAct: boolean
}

const HOURS = /^([01]\d|2[0-3]):[0-5]\d$/

/** The format a Prisma enum value stands for, in the agenda's words. */
const FORMATS: Record<string, WeekFormat> = { OnSite: 'on-site', Hybrid: 'hybrid', Remote: 'remote' }
export function weekFormatOf(value: string | null | undefined): WeekFormat | null {
  return value == null ? null : (FORMATS[value] ?? null)
}

async function timezoneOf(db: TransactionClient, congregationId: number): Promise<string> {
  const { timezone } = await db.congregation.findFirstOrThrow({
    where: { id: congregationId },
    select: { timezone: true },
  })
  return timezone
}

/** The local « HH:MM » a moment starts at in the congregation's zone. */
export function localTimeOf(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  return `${parts.find(p => p.type === 'hour')?.value}:${parts.find(p => p.type === 'minute')?.value}`
}

interface FieldDef {
  id: number
  type: string
}

type Answer = { value: string; memberId: number | null }

/** A repetition's answers by field id, as a map: the value each holds on `day` (a rotation's turn of that week). */
function answerMapOf(stored: unknown, day: string): Map<number, Answer> {
  return new Map(Object.entries(answersOn(readRuleAnswers(stored), day)).map(([id, answer]) => [Number(id), answer]))
}

/** A stored answer as its lines, as the list writes them: a person by name, anything else one line per line. */
function linesOf(field: FieldDef, answer: Answer | undefined, names: Map<number, string>) {
  if (answer == null) return []
  if (field.type === 'person') {
    const name = answer.memberId == null ? undefined : names.get(answer.memberId)
    return name == null ? [] : [name]
  }
  return answer.value
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
}

/** The displayed answers with their lines, in the kind's order; an answer with no line is left out. */
function fieldsOf(fields: FieldDef[], answers: Map<number, Answer>, names: Map<number, string>): WeekField[] {
  return fields.flatMap(field => {
    const lines = linesOf(field, answers.get(field.id), names)
    return lines.length > 0 ? [{ id: field.id, lines }] : []
  })
}

interface HolderSources {
  members: Map<
    number,
    { id: number; firstname: string | null; lastname: string | null; anonymizedAt: Date | null; leftAt: Date | null }
  >
  groups: Map<number, string>
}

/** A duty's holder as the document reads it; null for an open duty, or a person who has left. */
function holderOf(holder: RuleHolder | undefined, sources: HolderSources): WeekHolder | null {
  if (holder == null) return null
  if (holder.kind === 'text') return { kind: 'text', text: holder.text }
  if (holder.kind === 'group') {
    const name = sources.groups.get(holder.id)
    return name == null ? null : { kind: 'group', name }
  }
  const member = sources.members.get(holder.id)
  if (member == null || member.leftAt != null) return null
  return {
    kind: 'person',
    person: {
      id: member.id,
      firstname: member.firstname,
      lastname: member.lastname,
      anonymizedAt: member.anonymizedAt,
    },
  }
}

interface RuleContext {
  timed: boolean
  slots: { id: number; name: string }[]
  assignees: Record<number, RuleHolder>
  fields: FieldDef[]
  answers: Map<number, Answer>
  names: Map<number, string>
  sources: HolderSources
}

type RuleRow = {
  id: number
  weekDay: number
  startTime: string
  endTime: string
  name: string | null
  format: string | null
  validFrom: string
  validUntil: string | null
  generatedUntil: string | null
  restricted: boolean
  audience: { groupId: number | null; group: { name: string } | null }[]
}

/** One repetition as the document reads it, or null for a row the document cannot show (a bad weekday or time). */
function ruleOf(row: RuleRow, context: RuleContext): WeekRule | null {
  if (!Number.isInteger(row.weekDay) || row.weekDay < 0 || row.weekDay > 6) return null
  if (context.timed && !(HOURS.test(row.startTime) && HOURS.test(row.endTime))) return null
  const groupList = row.audience.flatMap(a =>
    a.groupId != null && a.group != null ? [{ id: a.groupId, name: a.group.name }] : [],
  )
  const audience: WeekAudience = !row.restricted
    ? { kind: 'everyone' }
    : groupList.length > 0
      ? { kind: 'groups', groups: groupList }
      : { kind: 'other' }
  return {
    id: row.id,
    weekDay: row.weekDay,
    startTime: context.timed ? row.startTime : null,
    name: row.name,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    generatedUntil: row.generatedUntil,
    format: weekFormatOf(row.format),
    fields: fieldsOf(context.fields, context.answers, context.names),
    tasks: context.slots.map(slot => ({
      label: slot.name,
      holder: holderOf(context.assignees[slot.id], context.sources),
    })),
    audience,
  }
}

/** The one-time changes and the grid of the « Agenda hebdomadaire » as one reader sees it, as of `now`. Null for a kind not the congregation's. */
export async function weekAgendaDocument(
  db: TransactionClient,
  congregationId: number,
  config: WeekDynamicConfig,
  now: Date,
  viewer: EventViewer,
  reader: WeekAgendaReader,
): Promise<WeekAgendaDocument | null> {
  const timeZone = await timezoneOf(db, congregationId)
  const today = formatDateForInput(now, timeZone)
  const horizonEnd = addDays(today, config.horizon * 7)
  const kind = await db.eventTemplate.findFirst({
    where: { id: config.kind, congregationId },
    select: { id: true, name: true, wholeDays: true },
  })
  if (kind == null) return null

  const fields = await db.eventKindField.findMany({
    where: { eventKindId: kind.id, congregationId, showOnDocuments: true },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true, type: true },
  })
  // The duties: the in-form duties of the chosen duty schedule, else of the first one the kind has.
  const dutyTemplates = await db.eventKindScheduleTemplate.findMany({
    where: { eventKindId: kind.id, inForm: true, scheduleTemplate: { kind: 'duty' } },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { scheduleTemplateId: true },
  })
  const dutyTemplateId = config.dutyTemplateId ?? dutyTemplates[0]?.scheduleTemplateId ?? null
  const slots =
    dutyTemplateId == null
      ? []
      : await db.templateItem.findMany({
          where: { congregationId, scheduleTemplateId: dutyTemplateId },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
          select: { id: true, name: true },
        })

  const rows = await db.recurrenceRule.findMany({
    where: {
      eventKindId: kind.id,
      congregationId,
      validFrom: { lte: horizonEnd },
      OR: [{ validUntil: null }, { validUntil: { gte: today } }],
    },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      weekDay: true,
      startTime: true,
      endTime: true,
      name: true,
      format: true,
      validFrom: true,
      validUntil: true,
      generatedUntil: true,
      restricted: true,
      fieldValues: true,
      assignees: true,
      audience: { select: { groupId: true, group: { select: { name: true } }, roleId: true, memberId: true } },
    },
  })
  const ruleIds = rows.map(row => row.id)
  // The week the document is for: a rotating value shows the turn of this week.
  const answersOf = new Map(rows.map(row => [row.id, answerMapOf(row.fieldValues, today)]))
  const assigneesOf = new Map(rows.map(row => [row.id, assigneesOn(readRuleAssignees(row.assignees), today)]))
  const holders = [...assigneesOf.values()].flatMap(assignees => Object.values(assignees))
  const memberIds = new Set<number>([
    ...holders.flatMap(holder => personOf(holder) ?? []),
    ...[...answersOf.values()].flatMap(answers =>
      [...answers.values()].flatMap(a => (a.memberId == null ? [] : [a.memberId])),
    ),
  ])
  const groupIds = new Set<number>(holders.flatMap(holder => (holder.kind === 'group' ? [holder.id] : [])))
  const members = await db.member.findMany({
    where: { congregationId, id: { in: [...memberIds] } },
    select: { id: true, firstname: true, lastname: true, anonymizedAt: true, leftAt: true },
  })
  const groups =
    groupIds.size === 0
      ? []
      : await db.publisherGroup.findMany({
          where: { congregationId, id: { in: [...groupIds] } },
          select: { id: true, name: true },
        })
  const sources: HolderSources = {
    members: new Map(members.map(member => [member.id, member])),
    groups: new Map(groups.map(group => [group.id, group.name])),
  }
  const names = new Map(members.map(member => [member.id, `${member.firstname} ${member.lastname}`.trim()]))

  const rules: WeekRule[] = rows.flatMap(row => {
    const rule = ruleOf(row, {
      timed: !kind.wholeDays,
      slots,
      assignees: assigneesOf.get(row.id) ?? {},
      fields,
      answers: answersOf.get(row.id) ?? new Map(),
      names,
      sources,
    })
    return rule == null ? [] : [rule]
  })

  const occurrenceWindow = { gte: today, lte: horizonEnd }
  // The days its occurrences stand for, of every event (a deleted one is « no meeting », whoever may see the others).
  const linked = await db.event.findMany({
    where: { congregationId, recurrenceRuleId: { in: ruleIds }, occurrenceDay: occurrenceWindow },
    select: { id: true, recurrenceRuleId: true, occurrenceDay: true },
  })
  const occurrences: WeekOccurrence[] = linked.flatMap(event =>
    event.recurrenceRuleId == null || event.occurrenceDay == null
      ? []
      : [{ ruleId: event.recurrenceRuleId, occurrenceDay: event.occurrenceDay }],
  )
  // A change shows only to the reader it is shown to: their visibility, and published schedules only.
  const shown = await db.event.findMany({
    where: { id: { in: linked.map(event => event.id) }, ...shownOnSchedules(viewer) },
    select: {
      id: true,
      recurrenceRuleId: true,
      occurrenceDay: true,
      startDate: true,
      allDay: true,
      format: true,
      fieldValues: { select: { fieldId: true, value: true, memberId: true } },
    },
  })
  const facts: WeekEventFact[] = shown.flatMap(event => {
    if (event.recurrenceRuleId == null || event.occurrenceDay == null) return []
    const answers = new Map(event.fieldValues.map(a => [a.fieldId, { value: a.value, memberId: a.memberId }]))
    return [
      {
        ruleId: event.recurrenceRuleId,
        occurrenceDay: event.occurrenceDay,
        day: dayOf(event.startDate, timeZone),
        startTime: event.allDay ? null : localTimeOf(event.startDate, timeZone),
        format: weekFormatOf(event.format),
        fields: fieldsOf(fields, answers, names),
      },
    ]
  })

  const plan = planWeekAgenda({
    kindName: kind.name,
    today,
    horizon: config.horizon,
    rules,
    occurrences,
    facts,
    viewer: { screen: reader.screen, groupId: reader.groupId, canAct: viewer.prepares },
  })
  return {
    type: DynamicType.Week,
    plan,
    kindName: kind.name,
    today,
    horizon: config.horizon,
    text: config.text,
    canAct: reader.screen && viewer.prepares,
  }
}

/** When the document last changed, for « mis à jour »: its repetitions, its linked events and the answers of those. */
export async function weekAgendaVersion(
  db: TransactionClient,
  congregationId: number,
  config: WeekDynamicConfig,
  now: Date,
  viewer: EventViewer,
): Promise<Date | null> {
  const today = formatDateForInput(now, await timezoneOf(db, congregationId))
  const window = { gte: today, lte: addDays(today, config.horizon * 7) }
  const [rule, event, answer] = await Promise.all([
    db.recurrenceRule.findFirst({
      where: { eventKindId: config.kind, congregationId },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    }),
    db.event.findFirst({
      where: { congregationId, templateId: config.kind, occurrenceDay: window, ...shownOnSchedules(viewer) },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    }),
    db.eventFieldValue.findFirst({
      where: {
        congregationId,
        field: { eventKindId: config.kind, showOnDocuments: true },
        event: { occurrenceDay: window },
      },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    }),
  ])
  const dates = [rule?.updatedAt, event?.updatedAt, answer?.updatedAt].filter((d): d is Date => d instanceof Date)
  return dates.length === 0 ? null : new Date(Math.max(...dates.map(date => date.getTime())))
}

/** The card's line on the board: how many repetitions are in force today, or nothing when none is. */
export async function weekAgendaPreview(
  db: TransactionClient,
  congregationId: number,
  config: WeekDynamicConfig,
  now: Date,
): Promise<string | null> {
  const today = formatDateForInput(now, await timezoneOf(db, congregationId))
  const count = await db.recurrenceRule.count({
    where: {
      eventKindId: config.kind,
      congregationId,
      validFrom: { lte: today },
      OR: [{ validUntil: null }, { validUntil: { gte: today } }],
    },
  })
  return count > 0 ? m.board_week_preview({ count }) : null
}
