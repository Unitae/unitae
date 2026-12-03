import { type Audience, FOR_EVERYONE } from '~/features/events/model/audience'
import { eventDatesOf } from '~/features/events/model/event-days'
import type { EventFieldValue } from '~/features/events/model/kind-field.type'
import { type RuleAssignees, readRuleAnswers, readRuleAssignees } from '~/features/events/model/rule-values'
import { audienceOf } from '~/features/events/server/event-audience.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * What an event's repetition says of it (spec D55, §5.6): its name, its day and hours (on the day it stands for), its
 * answers, its in-form people and who it is for. The event form marks what the event holds otherwise « Propre à cet évènement ».
 */
export interface RepetitionOrigin {
  ruleId: number
  weekDay: number
  startTime: string
  endTime: string
  name: string
  /** The repetition ended before the day the event stands for: it changed from a date, and the event stayed (§5.6). */
  leftBehind: boolean
  /** The repetition's dates on the day the event stands for. */
  startDate: Date
  endDate: Date
  answers: EventFieldValue[]
  assignees: RuleAssignees
  audience: Audience
}

/** The repetition an event stands for, read as it would make the event; null for an event no repetition holds. */
export async function repetitionOriginOf(
  db: TransactionClient,
  eventId: number,
  congregationId: number,
  timeZone: string,
): Promise<RepetitionOrigin | null> {
  const event = await db.event.findFirst({
    where: { id: eventId, congregationId },
    select: {
      occurrenceDay: true,
      recurrenceRule: {
        select: {
          id: true,
          weekDay: true,
          startTime: true,
          endTime: true,
          name: true,
          validUntil: true,
          fieldValues: true,
          assignees: true,
          eventKind: { select: { name: true, wholeDays: true, durationDays: true } },
        },
      },
    },
  })
  const rule = event?.recurrenceRule
  if (rule == null || event?.occurrenceDay == null) return null
  const dates = eventDatesOf(
    { ...rule.eventKind, startTime: rule.startTime, endTime: rule.endTime },
    event.occurrenceDay,
    timeZone,
  )
  return {
    ruleId: rule.id,
    weekDay: rule.weekDay,
    startTime: rule.startTime,
    endTime: rule.endTime,
    name: rule.name ?? rule.eventKind.name,
    leftBehind: rule.validUntil != null && rule.validUntil < event.occurrenceDay,
    startDate: dates.startDate,
    endDate: dates.endDate,
    answers: Object.entries(readRuleAnswers(rule.fieldValues)).map(([fieldId, answer]) => ({
      fieldId: Number(fieldId),
      value: answer.value,
      memberId: answer.memberId,
    })),
    assignees: readRuleAssignees(rule.assignees),
    audience: (await audienceOf(db, { recurrenceRuleId: rule.id }, congregationId)) ?? FOR_EVERYONE,
  }
}
