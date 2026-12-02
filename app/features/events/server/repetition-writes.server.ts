import type { Prisma } from '~/database/generated/client'
import { MAX_WEEKLY_KIND_DAYS } from '~/features/events/model/event-days'
import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import {
  type RuleAnswers,
  type RuleAssignees,
  readRuleAnswers,
  readRuleAssignees,
} from '~/features/events/model/rule-values'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { tellNamed } from '~/features/events/server/repetition-notices.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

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

export interface RepetitionWriteContext {
  congregationId: number
  actorId: number
}

/**
 * Creates a repetition of a kind (spec D55, D56) with its rhythm and values, its kind's row locked as every writer of
 * its events does (lockTemplates). Only what its kind asks is kept (keptValues). The people it names are told (D72).
 * Refused for a kind lasting more than a week, which can't come back every week. Null for a kind that is not the
 * congregation's, or a built-in one, which never recurs.
 */
export async function createRepetition(
  db: TransactionClient,
  kindId: number,
  draft: RepetitionDraft,
  ctx: RepetitionWriteContext,
): Promise<{ id: number } | { refused: 'week' } | null> {
  const kind = await lockedKind(db, kindId, ctx.congregationId)
  if (kind == null) return null
  if (kind.durationDays > MAX_WEEKLY_KIND_DAYS) return { refused: 'week' }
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

/** The kind's row locked, when it is the congregation's and not built in; null otherwise. */
async function lockedKind(db: TransactionClient, kindId: number, congregationId: number) {
  const kind = await db.eventTemplate.findFirst({
    where: { id: kindId, congregationId, key: { notIn: [...SYSTEM_TEMPLATE_KEYS] } },
    select: { id: true },
  })
  if (kind == null) return null
  await lockTemplates(db, [kind.id], congregationId)
  // Read again once locked: its length may have changed meanwhile.
  return db.eventTemplate.findFirst({
    where: { id: kindId, congregationId },
    select: { id: true, durationDays: true },
  })
}

/**
 * The values as the repetition keeps them: its name trimmed (none when blank), the answers to its kind's own questions,
 * and the people of the duties its kind fills in the form (D59), each a member of the congregation. What the repetition
 * `stored` of a duty the form does not show stays as it is.
 */
export async function keptValues(
  db: TransactionClient,
  kindId: number,
  input: RepetitionValues,
  congregationId: number,
  stored: { assignees: unknown } | null = null,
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
  // A duty its form does not show (taken out of it since) was not cleared there: its person stays.
  const shown = new Set(duties.map(duty => duty.id))
  const keptAssignees: RuleAssignees = Object.fromEntries(
    Object.entries(readRuleAssignees(stored?.assignees)).filter(([dutyId]) => !shown.has(Number(dutyId))),
  )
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
export function changedFields(
  before: { name: string | null; fieldValues: unknown; assignees: unknown },
  after: { name: string | null; fieldValues: unknown; assignees: unknown },
): string[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  return (['name', 'fieldValues', 'assignees'] as const).filter(key => !same(before[key], after[key]))
}
