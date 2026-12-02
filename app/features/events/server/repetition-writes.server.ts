import type { Prisma } from '~/database/generated/client'
import { dayNameInSentence } from '~/features/events/model/day-label'
import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import {
  type RuleAnswers,
  type RuleAssignees,
  readRuleAnswers,
  readRuleAssignees,
} from '~/features/events/model/rule-values'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { PROGRAMME_ASSIGNMENT_TYPE } from '~/features/events/server/notifications.server'
import { notify } from '~/features/notifications/index.server'
import * as m from '~/i18n/paraglide/messages'
import { notificationRecipientFilter } from '~/shared/auth/permissions.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { shortDay } from '~/shared/utils/format-day'

const logger = createLogger('repetition-writes')

/** What the repetition form saves besides its rhythm (spec D55): its events' name, its answers and in-form people. */
export interface RepetitionValues {
  name: string | null
  fieldValues: RuleAnswers
  assignees: RuleAssignees
}

/** A new repetition: when its events take place (D20), and its values. */
export interface RepetitionDraft extends RepetitionValues {
  weekDay: number
  startTime: string
  endTime: string
  validFrom: string
  validUntil: string | null
}

interface WriteContext {
  congregationId: number
  actorId: number
}

/**
 * Creates a repetition of a kind (spec D55, D56) with its rhythm and values, its kind's row locked as every writer of
 * its events does (lockTemplates). Only what its kind asks is kept (keptValues). The people it names are told (D72).
 * Null for a kind that is not the congregation's, or a built-in one, which never recurs.
 */
export async function createRepetition(
  db: TransactionClient,
  kindId: number,
  draft: RepetitionDraft,
  ctx: WriteContext,
): Promise<{ id: number } | null> {
  const kind = await lockedKind(db, kindId, ctx.congregationId)
  if (kind == null) return null
  const values = await keptValues(db, kind.id, draft, ctx.congregationId)
  const rule = await db.recurrenceRule.create({
    data: {
      eventKindId: kind.id,
      weekDay: draft.weekDay,
      startTime: draft.startTime,
      endTime: draft.endTime,
      validFrom: draft.validFrom,
      validUntil: draft.validUntil,
      ...values,
      congregationId: ctx.congregationId,
    },
  })
  audit({
    action: AuditAction.RecurrenceRuleCreated,
    congregationId: ctx.congregationId,
    actorId: ctx.actorId,
    entityType: 'RecurrenceRule',
    entityId: rule.id,
    metadata: { eventKindId: kind.id },
  })
  await tellNamed(db, rule.id, {}, ctx)
  return { id: rule.id }
}

/**
 * Changes a repetition's name, answers and in-form people (spec D55), for the events it creates from then on; its
 * rhythm changes from a date (« À partir du », plan 7d-3a). Only what its kind asks is kept, and only a person it newly
 * names is told (D72). Null for a repetition that is not the congregation's.
 */
export async function updateRepetitionValues(
  db: TransactionClient,
  ruleId: number,
  input: RepetitionValues,
  ctx: WriteContext,
): Promise<{ id: number } | null> {
  const found = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId: ctx.congregationId },
    select: { eventKindId: true },
  })
  if (found == null) return null
  await lockTemplates(db, [found.eventKindId], ctx.congregationId)
  const before = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId: ctx.congregationId },
    select: { assignees: true, name: true, fieldValues: true },
  })
  if (before == null) return null
  const values = await keptValues(db, found.eventKindId, input, ctx.congregationId)
  await db.recurrenceRule.update({
    where: { id_congregationId: { id: ruleId, congregationId: ctx.congregationId } },
    data: values,
  })
  audit({
    action: AuditAction.RecurrenceRuleUpdated,
    congregationId: ctx.congregationId,
    actorId: ctx.actorId,
    entityType: 'RecurrenceRule',
    entityId: ruleId,
    metadata: { fields: changedFields(before, values) },
  })
  await tellNamed(db, ruleId, readRuleAssignees(before.assignees), ctx)
  return { id: ruleId }
}

/** The kind's row locked, when it is the congregation's and not built in; null otherwise. */
async function lockedKind(db: TransactionClient, kindId: number, congregationId: number) {
  const kind = await db.eventTemplate.findFirst({
    where: { id: kindId, congregationId, key: { notIn: [...SYSTEM_TEMPLATE_KEYS] } },
    select: { id: true },
  })
  if (kind == null) return null
  await lockTemplates(db, [kind.id], congregationId)
  return kind
}

/**
 * The values as the repetition keeps them: its name trimmed (none when blank), the answers to its kind's own questions,
 * and the people of the duties its kind fills in the form (D59), each a member of the congregation.
 */
async function keptValues(
  db: TransactionClient,
  kindId: number,
  input: RepetitionValues,
  congregationId: number,
): Promise<{ name: string | null; fieldValues: Prisma.InputJsonObject; assignees: Prisma.InputJsonObject }> {
  const answers = readRuleAnswers(input.fieldValues)
  const assignees = readRuleAssignees(input.assignees)
  const people = [
    ...Object.values(answers).flatMap(answer => (answer.memberId == null ? [] : [answer.memberId])),
    ...Object.values(assignees),
  ]
  const [fields, duties, members] = await Promise.all([
    db.eventKindField.findMany({
      where: { eventKindId: kindId, congregationId, id: { in: Object.keys(answers).map(Number) } },
      select: { id: true },
    }),
    db.templateItem.findMany({
      where: {
        congregationId,
        id: { in: Object.keys(assignees).map(Number) },
        scheduleTemplate: {
          kind: ScheduleKind.Duty,
          eventKinds: { some: { eventKindId: kindId, inForm: true } },
        },
      },
      select: { id: true },
    }),
    db.member.findMany({ where: { congregationId, id: { in: people } }, select: { id: true } }),
  ])
  const known = new Set(members.map(member => member.id))
  const keptAnswers: RuleAnswers = {}
  for (const field of fields) {
    const answer = answers[field.id]
    if (answer == null || (answer.memberId != null && !known.has(answer.memberId))) continue
    if (answer.memberId == null && answer.value.trim() === '') continue
    keptAnswers[field.id] = answer
  }
  const keptAssignees: RuleAssignees = {}
  for (const duty of duties) {
    const memberId = assignees[duty.id]
    if (memberId != null && known.has(memberId)) keptAssignees[duty.id] = memberId
  }
  const name = input.name?.trim() ?? ''
  return {
    name: name === '' ? null : name,
    fieldValues: keptAnswers as unknown as Prisma.InputJsonObject,
    assignees: keptAssignees as unknown as Prisma.InputJsonObject,
  }
}

/** Which of its values a change touched, for the journal: names only, never what they hold. */
function changedFields(
  before: { name: string | null; fieldValues: unknown; assignees: unknown },
  after: { name: string | null; fieldValues: unknown; assignees: unknown },
): string[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  return (['name', 'fieldValues', 'assignees'] as const).filter(key => !same(before[key], after[key]))
}

/**
 * Tells each person the repetition now names in a duty and did not name before (D72): the assignment notice, worded for
 * a repetition (« chaque mercredi à 9:30, à partir du 9 déc. »), once per person and duty. Its events created later tell
 * nobody. A person with no active account is skipped, as every assignment notice does.
 */
async function tellNamed(db: TransactionClient, ruleId: number, before: RuleAssignees, ctx: WriteContext) {
  const rule = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId: ctx.congregationId },
    select: {
      weekDay: true,
      startTime: true,
      validFrom: true,
      name: true,
      assignees: true,
      eventKind: { select: { name: true, wholeDays: true } },
    },
  })
  if (rule == null) return
  const named = Object.entries(readRuleAssignees(rule.assignees)).filter(
    ([dutyId, memberId]) => before[Number(dutyId)] !== memberId,
  )
  if (named.length === 0) return
  const duties = new Map(
    (
      await db.templateItem.findMany({
        where: { congregationId: ctx.congregationId, id: { in: named.map(([dutyId]) => Number(dutyId)) } },
        select: { id: true, name: true },
      })
    ).map(duty => [duty.id, duty.name]),
  )
  const day = dayNameInSentence(rule.weekDay)
  const from = shortDay(rule.validFrom, rule.validFrom)
  const eventDate = rule.eventKind.wholeDays
    ? m.repetitions_notice_when_days({ day, from })
    : m.repetitions_notice_when({ day, start: rule.startTime, from })
  for (const [dutyId, memberId] of named) {
    const account = await db.userAccount.findFirst({
      where: { memberId, congregationId: ctx.congregationId, ...notificationRecipientFilter },
      select: { id: true },
    })
    if (account == null) {
      logger.debug('repetition notice skipped: no active linked account', { memberId, ruleId })
      continue
    }
    await notify(db, {
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      entityType: 'RecurrenceRule',
      entityId: ruleId,
      congregationId: ctx.congregationId,
      recipientId: account.id,
      actorId: ctx.actorId,
      payload: {
        // No event yet: the repetition's own id, which the notice reads nowhere but its shape.
        eventId: ruleId,
        eventName: rule.name ?? rule.eventKind.name,
        eventDate,
        assignmentName: duties.get(Number(dutyId)) ?? '',
        role: 'servant',
        link: '/board',
      },
    })
  }
}
