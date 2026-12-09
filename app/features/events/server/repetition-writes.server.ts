import type { Prisma } from '~/database/generated/client'
import type { Audience, AudienceRefusal } from '~/features/events/model/audience'
import type { EventFormatValue } from '~/features/events/model/event-format.type'
import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import { dayBefore } from '~/features/events/model/repetition-change-writes'
import { isRotation, type RuleEntry, sameTurns } from '~/features/events/model/rule-rotation'
import {
  answersIn,
  holdersOf,
  type RuleAnswers,
  type RuleAssignees,
  readRuleAnswers,
  readRuleAssignees,
  sameHolder,
  storedRuleAnswers,
  storedRuleAssignees,
} from '~/features/events/model/rule-values'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { newAudience, writeAudience } from '~/features/events/server/event-audience.server'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { isGiveable, knownHolders } from '~/features/events/server/rule-values.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** What the repetition form saves besides its rhythm: its events' name, format, its answers and in-form people. */
export interface RepetitionValues {
  name: string | null
  /** « Format »: null for not set; undefined when the form does not give one, which keeps the stored one. */
  format?: EventFormatValue | null
  fieldValues: RuleAnswers
  assignees: RuleAssignees
  /** « Pour qui »: as it is, or its kind's default on a new one, when the form says nothing of it. */
  audience?: Audience
}

/** A new repetition: when its events take place, and its values. */
export interface RepetitionDraft extends RepetitionValues {
  weekDay: number
  startTime: string
  endTime: string
  validFrom: string
  validUntil: string | null
}

export interface RepetitionWriteContext {
  congregationId: number
  actorId: number
}

/**
 * Creates a repetition of a kind with its rhythm and values, its kind's row locked as every writer of
 * its events does (lockTemplates). Only what its kind asks is kept (keptValues). The people it names are told when
 * a schedule of theirs is published, as any assignee is.
 * Null for a kind that is not the congregation's, or a built-in one, which never recurs; refused, creating nothing, for
 * an audience that cannot be (audienceRefusal).
 */
export async function createRepetition(
  db: TransactionClient,
  kindId: number,
  draft: RepetitionDraft,
  ctx: RepetitionWriteContext,
): Promise<{ id: number } | { refused: AudienceRefusal } | null> {
  const kind = await lockedKind(db, kindId, ctx.congregationId)
  if (kind == null) return null
  const audience = await newAudience(db, draft.audience, kind, ctx.congregationId)
  if ('refused' in audience) return { refused: audience.refused }
  const values = await keptValues(db, kind.id, draft, ctx.congregationId)
  const rule = await db.recurrenceRule.create({
    data: {
      eventKindId: kind.id,
      weekDay: draft.weekDay,
      startTime: draft.startTime,
      endTime: draft.endTime,
      validFrom: draft.validFrom,
      validUntil: draft.validUntil,
      // Nothing of it made before its first day: the job reads its own mark only, and with none it would start
      // after its kind's last event, one left ahead among them.
      generatedUntil: dayBefore(draft.validFrom),
      ...values,
      restricted: audience.audience.restricted,
      congregationId: ctx.congregationId,
    },
  })
  await writeAudience(db, { recurrenceRuleId: rule.id }, audience.audience, ctx.congregationId)
  audit({
    action: AuditAction.RecurrenceRuleCreated,
    congregationId: ctx.congregationId,
    actorId: ctx.actorId,
    entityType: 'RecurrenceRule',
    entityId: rule.id,
    metadata: { eventKindId: kind.id },
  })
  return { id: rule.id }
}

/** The kind's row locked, when it is the congregation's and not built in; null otherwise. */
async function lockedKind(db: TransactionClient, kindId: number, congregationId: number) {
  const kind = await db.eventTemplate.findFirst({
    where: { id: kindId, congregationId, key: { notIn: [...SYSTEM_TEMPLATE_KEYS] } },
    select: { id: true },
  })
  if (kind == null) return null
  await lockTemplates(db, [kind.id], congregationId)
  // Read again once locked: it may have gone meanwhile.
  return db.eventTemplate.findFirst({
    where: { id: kindId, congregationId },
    select: { id: true, attendanceKind: true },
  })
}

/**
 * The values as the repetition keeps them: its name trimmed (none when blank), the answers to its kind's own questions,
 * and the people of the duties its kind fills in the form, each a member of the congregation. What the repetition
 * `stored` of a duty the form does not show stays as it is. A rotation keeps the position of each turn the congregation
 * no longer allows as an empty turn (never compacted), and keeps its swap records only while its list and first day are
 * the ones stored: a new list or first day starts without them.
 */
export async function keptValues(
  db: TransactionClient,
  kindId: number,
  input: RepetitionValues,
  congregationId: number,
  stored: { assignees: unknown; fieldValues?: unknown; format?: EventFormatValue | null } | null = null,
): Promise<{
  name: string | null
  format: EventFormatValue | null
  fieldValues: Prisma.InputJsonObject
  assignees: Prisma.InputJsonObject
}> {
  const answers = readRuleAnswers(input.fieldValues)
  // Read as the form gives them, already holders: a stored one would read them as bare ids.
  const assignees: RuleAssignees = input.assignees
  const people = answersIn(answers).flatMap(answer => (answer.memberId == null ? [] : [answer.memberId]))
  // One query at a time: the transaction client runs one query at a time.
  const fields = await db.eventKindField.findMany({
    where: { eventKindId: kindId, congregationId, id: { in: Object.keys(answers).map(Number) } },
    select: { id: true },
  })
  const duties = await db.templateItem.findMany({
    where: {
      congregationId,
      scheduleTemplate: {
        kind: ScheduleKind.Duty,
        eventKinds: { some: { eventKindId: kindId, inForm: true } },
      },
    },
    select: { id: true, allowsGroup: true, allowsText: true },
  })
  const holders = await knownHolders(db, holdersOf(assignees), congregationId)
  const members = await db.member.findMany({ where: { congregationId, id: { in: people } }, select: { id: true } })
  const known = new Set(members.map(member => member.id))
  const storedAnswers = readRuleAnswers(stored?.fieldValues)
  const keptAnswers: RuleAnswers = {}
  for (const field of fields) {
    const entry = answers[field.id]
    if (entry == null) continue
    const kept = keepEntry(
      entry,
      storedAnswers[field.id],
      answer => (answer.memberId == null ? answer.value.trim() !== '' : known.has(answer.memberId)),
      (a, b) => a.value === b.value && a.memberId === b.memberId,
    )
    if (kept != null) keptAnswers[field.id] = kept
  }
  // A duty its form does not show (taken out of it since) was not cleared there: its person stays.
  const shown = new Set(duties.map(duty => duty.id))
  const storedDuties = readRuleAssignees(stored?.assignees)
  const keptAssignees: RuleAssignees = Object.fromEntries(
    Object.entries(storedDuties).filter(([dutyId]) => !shown.has(Number(dutyId))),
  )
  for (const duty of duties) {
    const entry = assignees[duty.id]
    if (entry == null) continue
    const kept = keepEntry(entry, storedDuties[duty.id], holder => isGiveable(holder, duty, holders), sameHolder)
    if (kept != null) keptAssignees[duty.id] = kept
  }
  const name = input.name?.trim() ?? ''
  return {
    name: name === '' ? null : name,
    format: input.format === undefined ? (stored?.format ?? null) : input.format,
    fieldValues: storedRuleAnswers(keptAnswers) as Prisma.InputJsonObject,
    assignees: storedRuleAssignees(keptAssignees) as Prisma.InputJsonObject,
  }
}

/**
 * One value as it is kept: a single value, or none when the congregation does not allow it; a rotation keeps every turn
 * in place (an empty one where it is not allowed), with the swap records of the stored rotation only when it turns
 * through the same list from the same first day.
 */
function keepEntry<T>(
  entry: RuleEntry<T>,
  stored: RuleEntry<T> | undefined,
  allowed: (turn: T) => boolean,
  same: (a: T, b: T) => boolean,
): RuleEntry<T> | null {
  if (!isRotation(entry)) return allowed(entry) ? entry : null
  const turns = entry.turns.map(turn => (turn != null && allowed(turn) ? turn : null))
  const previous = stored != null && isRotation(stored) ? stored : null
  const kept = previous != null && sameTurns(previous, { turns, from: entry.from }, same) ? previous.swaps : {}
  return { turns, from: entry.from, swaps: kept }
}

/** Which of its values a change touched, for the journal: names only, never what they hold. */
export function changedFields(
  before: { name: string | null; format: EventFormatValue | null; fieldValues: unknown; assignees: unknown },
  after: { name: string | null; format: EventFormatValue | null; fieldValues: unknown; assignees: unknown },
): string[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  return (['name', 'format', 'fieldValues', 'assignees'] as const).filter(key => !same(before[key], after[key]))
}
