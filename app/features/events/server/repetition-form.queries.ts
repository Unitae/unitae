import { countsInAverages, parseAttendanceKind } from '~/features/events/model/attendance-kind.type'
import { type Audience, FOR_EVERYONE } from '~/features/events/model/audience'
import type { AudienceChoices } from '~/features/events/model/audience-form'
import type { DutyGroup } from '~/features/events/model/duty-holder'
import type { EventFormatValue } from '~/features/events/model/event-format.type'
import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import type { EventFieldValue, KindField } from '~/features/events/model/kind-field.type'
import { type KindHabit, kindHabit } from '~/features/events/model/kind-habit'
import type { RuleEntry } from '~/features/events/model/rule-rotation'
import {
  type RuleAnswer,
  type RuleAssignees,
  readRuleAnswers,
  readRuleAssignees,
} from '~/features/events/model/rule-values'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { audienceChoices } from '~/features/events/server/audience-choices.queries'
import { dutyGroupsFor } from '~/features/events/server/duty-holder-kinds.server'
import { audienceOf } from '~/features/events/server/event-audience.server'
import { kindFieldsOf } from '~/features/events/server/kind-fields.queries'
import { kindHabits } from '~/features/events/server/kind-habit.queries'
import type { TransactionClient } from '~/shared/infra/db.server'

/** A duty its kind fills in the form, named by its template item, under its schedule template's name. */
export interface RepetitionDuty {
  id: number
  name: string
  scheduleName: string | null
  /** What the duty allows beside a person. */
  allowsGroup: boolean
  allowsText: boolean
}

/** What the repetition form shows. */
export interface RepetitionFormData {
  kind: {
    id: number
    name: string
    wholeDays: boolean
    durationDays: number
    /** What its other repetitions say: a new one starts from their latest. */
    habit: KindHabit
  }
  fields: KindField[]
  duties: RepetitionDuty[]
  /** The publisher groups a duty may go to, when one does. */
  groups: DutyGroup[]
  /** Whom a « person » question or a duty may name: the congregation's people still with it. */
  people: { id: number; firstname: string | null; lastname: string | null }[]
  /** « Pour qui »: the repetition's, or its kind's default on a new one. None for a kind counted. */
  audience: { value: Audience; choices: AudienceChoices } | null
  rule: {
    id: number
    weekDay: number
    startTime: string
    endTime: string
    validFrom: string
    validUntil: string | null
    name: string | null
    format: EventFormatValue | null
    /** Each question's answer: one value, or a rotation of them (« À tour de rôle »). */
    answers: { fieldId: number; entry: RuleEntry<RuleAnswer> }[]
    assignees: RuleAssignees
  } | null
}

/**
 * The form of a new repetition of `kindId`, or of the repetition `ruleId` (its kind read from it): its kind's questions,
 * the duties its kind fills in the form, in their schedule template's order then theirs, the people it may name, and
 * what the repetition holds. Null for a kind or a repetition that is not the congregation's, or a built-in kind.
 */
export async function repetitionFormData(
  db: TransactionClient,
  target: { kindId: number | null; ruleId: number | null },
  congregationId: number,
  today: string,
): Promise<RepetitionFormData | null> {
  const stored =
    target.ruleId == null
      ? null
      : await db.recurrenceRule.findFirst({
          where: { id: target.ruleId, congregationId },
          select: {
            id: true,
            eventKindId: true,
            weekDay: true,
            startTime: true,
            endTime: true,
            validFrom: true,
            validUntil: true,
            name: true,
            format: true,
            fieldValues: true,
            assignees: true,
          },
        })
  const kindId = stored?.eventKindId ?? target.kindId
  if (kindId == null || (target.ruleId != null && stored == null)) return null
  const kind = await db.eventTemplate.findFirst({
    where: { id: kindId, congregationId, key: { notIn: [...SYSTEM_TEMPLATE_KEYS] } },
    select: {
      id: true,
      name: true,
      wholeDays: true,
      durationDays: true,
      attendanceKind: true,
    },
  })
  if (kind == null) return null
  // One query at a time: the transaction client runs one query at a time.
  const habits = await kindHabits(db, [kind.id], { congregationId, today })
  const fields = await kindFieldsOf(db, kind.id, congregationId)
  const links = await db.eventKindScheduleTemplate.findMany({
    where: { eventKindId: kind.id, congregationId, inForm: true, scheduleTemplate: { kind: ScheduleKind.Duty } },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: {
      scheduleTemplate: {
        select: {
          name: true,
          items: {
            select: { id: true, name: true, allowsGroup: true, allowsText: true },
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
          },
        },
      },
    },
  })
  const people = await db.member.findMany({
    where: { congregationId, leftAt: null },
    select: { id: true, firstname: true, lastname: true },
    orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }, { id: 'asc' }],
  })
  const duties = links.flatMap(link =>
    link.scheduleTemplate.items.map(item => ({
      id: item.id,
      name: item.name,
      scheduleName: link.scheduleTemplate.name,
      allowsGroup: item.allowsGroup,
      allowsText: item.allowsText,
    })),
  )
  const groups = await dutyGroupsFor(
    db,
    duties.map(duty => (duty.allowsGroup ? { allowsGroup: true as const } : {})),
    congregationId,
  )
  const rule =
    stored == null
      ? null
      : {
          id: stored.id,
          weekDay: stored.weekDay,
          startTime: stored.startTime,
          endTime: stored.endTime,
          validFrom: stored.validFrom,
          validUntil: stored.validUntil,
          name: stored.name,
          format: stored.format,
          answers: Object.entries(readRuleAnswers(stored.fieldValues)).map(([fieldId, entry]) => ({
            fieldId: Number(fieldId),
            entry,
          })),
          assignees: readRuleAssignees(stored.assignees),
        }
  const { attendanceKind, ...shown } = kind
  const audience = countsInAverages(parseAttendanceKind(attendanceKind))
    ? null
    : await audienceOfForm(
        db,
        stored == null ? { eventKindId: kind.id } : { recurrenceRuleId: stored.id },
        congregationId,
      )
  return {
    kind: { ...shown, habit: habits.get(kind.id) ?? kindHabit([], today) },
    fields,
    duties,
    groups,
    people,
    audience,
    rule,
  }
}

/** What « Pour qui » holds and offers, someone it names who has left included. */
async function audienceOfForm(
  db: TransactionClient,
  holder: { eventKindId: number } | { recurrenceRuleId: number },
  congregationId: number,
): Promise<{ value: Audience; choices: AudienceChoices }> {
  const value = (await audienceOf(db, holder, congregationId)) ?? FOR_EVERYONE
  return { value, choices: await audienceChoices(db, congregationId, value) }
}
