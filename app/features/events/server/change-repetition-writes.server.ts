import type { Audience } from '~/features/events/model/audience'
import type { EventFormatValue } from '~/features/events/model/event-format.type'
import { type ChangeOutcome, type PlannedEvent, weeksDone } from '~/features/events/model/repetition-change'
import { writeAudience } from '~/features/events/server/event-audience.server'
import type { keptValues } from '~/features/events/server/repetition-writes.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { addDays } from '~/shared/utils/calendar-day'

// What a change from a date writes: the repetition in place or replaced, and what becomes of each coming event.
// Split from change-repetition.server.ts, which decides what changes; nothing here decides anything.

/** Why an event that stays is changed on its own from then on: nothing of it follows its repetition any more. */
export const STAYS_OWN: ReadonlySet<ChangeOutcome> = new Set<ChangeOutcome>(['left', 'late', 'end'])

/** Writes what each event does: what it stands for, and for those that follow their day, hours and name. */
export async function writeEvents(
  db: TransactionClient,
  planned: PlannedEvent[],
  to: {
    ruleId: number
    renamed: Set<number>
    name: string
    formatted: Set<number>
    format: EventFormatValue | null
    congregationId: number
  },
) {
  const { congregationId } = to
  const idsOf = (is: (event: PlannedEvent) => boolean) => planned.filter(is).map(event => event.id)
  const dropped = idsOf(event => event.outcome === 'dropped')
  if (dropped.length > 0) await db.event.deleteMany({ where: { id: { in: dropped }, congregationId } })
  // Let go of first, all at once: the day one leaves may be the one another takes (the unique index).
  const loosed = idsOf(event => event.outcome !== 'dropped' && event.link !== 'same')
  await db.event.updateMany({
    where: { id: { in: loosed }, congregationId },
    data: { recurrenceRuleId: null, occurrenceDay: null },
  })
  const own = idsOf(event => STAYS_OWN.has(event.outcome) && event.link !== 'none')
  await db.event.updateMany({ where: { id: { in: own }, congregationId }, data: { changedOnce: true } })
  for (const event of planned) {
    if (event.link !== 'next') continue
    const { startDate, endDate, allDay } = event
    await db.event.update({
      where: { id_congregationId: { id: event.id, congregationId } },
      data: {
        recurrenceRuleId: to.ruleId,
        occurrenceDay: event.day,
        ...(event.outcome === 'follows' && {
          startDate,
          endDate,
          allDay,
          ...(to.renamed.has(event.id) ? { name: to.name } : {}),
          ...(to.formatted.has(event.id) ? { format: to.format } : {}),
        }),
      },
    })
  }
}

type StoredRule = {
  id: number
  eventKindId: number
  weekDay: number
  validFrom: string
  validUntil: string | null
  generatedUntil: string | null
}

/** The repetition changed in place, or ended the day before `from` and another started on it; answers the one in force. */
export async function writeRule(
  db: TransactionClient,
  rule: StoredRule,
  values: {
    weekDay: number
    startTime: string
    endTime: string
    name: string | null
    format: EventFormatValue | null
    fieldValues: RepetitionJson
    assignees: RepetitionJson
  },
  audience: Audience,
  ctx: { from: string; inPlace: boolean; congregationId: number },
): Promise<number> {
  const { from, inPlace, congregationId } = ctx
  const key = { id_congregationId: { id: rule.id, congregationId } }
  // Its own mark says what was made: the kind's is neither read nor written.
  const made = rule.generatedUntil
  // A mark before its first day is of nothing it made: no week of it is done.
  const generatedUntil = made != null && made < rule.validFrom ? made : weeksDone(made, rule.weekDay)
  if (inPlace) {
    await db.recurrenceRule.update({ where: key, data: { ...values, generatedUntil } })
    await writeAudience(db, { recurrenceRuleId: rule.id }, audience, congregationId)
    return rule.id
  }
  await db.recurrenceRule.update({ where: key, data: { validUntil: addDays(from, -1) } })
  const next = await db.recurrenceRule.create({
    data: {
      ...values,
      eventKindId: rule.eventKindId,
      validFrom: from,
      validUntil: rule.validUntil,
      generatedUntil,
      // The one that takes over is for the same people, unless the form says otherwise.
      restricted: audience.restricted,
      congregationId,
    },
    select: { id: true },
  })
  await writeAudience(db, { recurrenceRuleId: next.id }, audience, congregationId)
  return next.id
}

type RepetitionJson = Awaited<ReturnType<typeof keptValues>>['fieldValues']
