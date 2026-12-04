import { type Audience, type AudienceRefusal, FOR_EVERYONE, sameAudience } from '~/features/events/model/audience'
import {
  type ChangeOutcome,
  changeStart,
  type PlannedEvent,
  planRepetitionChange,
  weeksDone,
} from '~/features/events/model/repetition-change'
import { readRuleAnswers, readRuleAssignees } from '~/features/events/model/rule-values'
import {
  audienceOf,
  audienceRefusal,
  followAudience,
  writeAudience,
} from '~/features/events/server/event-audience.server'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { localeOf, tellChangedHands } from '~/features/events/server/publication-notices.server'
import { assignmentsOfEvents } from '~/features/events/server/published-assignments.queries'
import { comingEvents } from '~/features/events/server/repetition-events.queries'
import { tellMoved } from '~/features/events/server/repetition-notices.server'
import {
  changedFields,
  keptValues,
  type RepetitionValues,
  type RepetitionWriteContext,
} from '~/features/events/server/repetition-writes.server'
import { giveChangedValues } from '~/features/events/server/rule-values.server'
import { isLocale } from '~/i18n/paraglide/runtime'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import { addDays, dayOf } from '~/shared/utils/calendar-day'
import { DEFAULT_LOCALE } from '~/shared/utils/language'
import { runWithLocale } from '~/shared/utils/locale-scope.server'

const logger = createLogger('change-repetition')

/** What « Modifier la règle de récurrence » saves: its rhythm and values from a date on. */
export interface RepetitionChange extends RepetitionValues {
  weekDay: number
  startTime: string
  endTime: string
  /** « À partir du », a local day. */
  from: string
  /** « Déplacer aussi les N évènements préparés ». */
  movePrepared: boolean
}

export type RepetitionChangeResult =
  /** The repetition in force from `from` (null when nothing changed), and what became of its coming events. */
  | { id: number; from: string | null; moved: number; left: number; dropped: number }
  /** A date gone by or after its end; a repetition that has ended; an audience that cannot be. */
  | { refused: 'from' | 'ended' | AudienceRefusal }

interface ChangeContext extends RepetitionWriteContext {
  timeZone: string
  now: Date
}

const RULE_SELECT = {
  id: true,
  eventKindId: true,
  weekDay: true,
  startTime: true,
  endTime: true,
  validFrom: true,
  validUntil: true,
  generatedUntil: true,
  name: true,
  fieldValues: true,
  assignees: true,
} as const

/**
 * Changes a repetition from a date on (« À partir du », spec D20, D57, §5.6): it ends the day before and another, with
 * the new rhythm and values, takes over until its end; from its first day or before, it is changed in place. Each coming
 * event does what the form listed (planRepetitionChange): one that follows is moved and given the new values but for what
 * it holds of its own (D55), as the system, so it stays untouched; one that stays is an exception of the repetition that
 * takes over, changed on its own from then on when it was not; one its new day already has is dropped.
 *
 * Its kind's row is locked first, then its events, like the recurring-events job and creation. The people of published
 * schedules it moves are told (D67), and so are those it gives a published assignment or takes one from, by the rule of a
 * single event (tellChangedHands). A save that changes nothing writes nothing. Null for a repetition that is not the congregation's.
 */
export async function changeRepetition(
  db: TransactionClient,
  ruleId: number,
  input: RepetitionChange,
  ctx: ChangeContext,
): Promise<RepetitionChangeResult | null> {
  const { congregationId, timeZone, now } = ctx
  const where = { id: ruleId, congregationId }
  const found = await db.recurrenceRule.findFirst({ where, select: { eventKindId: true } })
  if (found == null) return null
  await lockTemplates(db, [found.eventKindId], congregationId)
  const rule = await db.recurrenceRule.findFirst({
    where,
    select: {
      ...RULE_SELECT,
      eventKind: {
        select: { name: true, wholeDays: true, durationDays: true, generatedUntil: true, attendanceKind: true },
      },
    },
  })
  if (rule == null) return null
  const today = dayOf(now, timeZone)
  if (rule.validUntil != null && rule.validUntil < today) return { refused: 'ended' }
  if (input.from < today) return { refused: 'from' }

  const audience = (await audienceOf(db, { recurrenceRuleId: rule.id }, congregationId)) ?? FOR_EVERYONE
  const asked = input.audience ?? audience
  const unfit = await audienceRefusal(db, asked, audience, rule.eventKind.attendanceKind, congregationId)
  if (unfit != null) return { refused: unfit }

  const values = await keptValues(db, rule.eventKindId, input, congregationId, rule)
  // A kind of whole days has no hours: its repetition keeps its own, unread.
  const after = rule.eventKind.wholeDays
    ? { weekDay: input.weekDay, startTime: rule.startTime, endTime: rule.endTime }
    : { weekDay: input.weekDay, startTime: input.startTime, endTime: input.endTime }
  const rhythmChanges =
    after.weekDay !== rule.weekDay || after.startTime !== rule.startTime || after.endTime !== rule.endTime
  const fields = [...changedFields(rule, values), ...(sameAudience(audience, asked) ? [] : ['audience'])]
  if (!rhythmChanges && fields.length === 0) return { id: rule.id, from: null, moved: 0, left: 0, dropped: 0 }

  const { from, inPlace } = changeStart(rule, input.from, after.weekDay)
  if (rule.validUntil != null && from > rule.validUntil) return { refused: 'from' }
  // A count, a part or an answer written meanwhile waits for this, or is seen by it.
  await db.$queryRaw`SELECT "id" FROM "Event" WHERE "recurrenceRuleId" = ${rule.id} AND "congregationId" = ${congregationId} AND "occurrenceDay" >= ${from} ORDER BY "id" FOR UPDATE`
  const { events, taken } = await comingEvents(db, rule.eventKindId, rule.id, from, ctx)
  const planned = planRepetitionChange({
    events,
    taken,
    kind: rule.eventKind,
    after,
    end: rule.validUntil,
    movePrepared: input.movePrepared,
    timeZone,
    now,
  })

  const touchedIds = planned.map(event => event.id)
  const before = await assignmentsOfEvents(db, touchedIds, congregationId)
  const targetId = await writeRule(db, rule, { ...after, ...values }, asked, { from, inPlace, congregationId })
  const follows = planned.filter(event => event.outcome === 'follows')
  await writeEvents(db, planned, {
    ruleId: targetId,
    // A name of its own stays.
    renamed: new Set(events.filter(event => event.name === (rule.name ?? rule.eventKind.name)).map(event => event.id)),
    name: values.name ?? rule.eventKind.name,
    congregationId,
  })
  const states = new Map(events.map(event => [event.id, event.state]))
  await giveChangedValues(
    db,
    follows.map(event => ({
      id: event.id,
      startDate: event.startDate,
      endDate: event.endDate,
      moves: event.moves,
      untouched: states.get(event.id) === 'untouched',
    })),
    {
      answers: { before: readRuleAnswers(rule.fieldValues), after: readRuleAnswers(values.fieldValues) },
      assignees: { before: readRuleAssignees(rule.assignees), after: readRuleAssignees(values.assignees) },
    },
    congregationId,
  )

  await followAudience(
    db,
    follows.map(event => event.id),
    { before: audience, after: asked },
    congregationId,
  )

  const moved = follows.filter(event => event.moves)
  const left = planned.filter(event => STAYS_OWN.has(event.outcome)).length
  const dropped = planned.filter(event => event.outcome === 'dropped').length
  const result = { id: targetId, from, moved: moved.length, left, dropped }
  audit({
    action: AuditAction.RecurrenceRuleUpdated,
    congregationId,
    actorId: ctx.actorId,
    entityType: 'RecurrenceRule',
    entityId: rule.id,
    metadata: {
      fields: [...(rhythmChanges ? ['rhythm'] : []), ...fields],
      from,
      moved: result.moved,
      left: result.left,
      dropped: result.dropped,
      ...(targetId === rule.id ? {} : { replacedBy: targetId }),
    },
  })
  // The assignments it gave or took away, by single events' rule, then those that only moved.
  const newly = new Set<string>()
  await tell(ctx, 'changed hands', () =>
    inSavepoint(db, async () => {
      const told = await tellChangedHands(db, before, {
        ruleId: targetId,
        eventIds: touchedIds,
        congregationId,
        actorId: ctx.actorId,
        timeZone,
      })
      for (const key of told) newly.add(key)
    }),
  )
  const places = new Map(events.map(event => [event.id, event]))
  await tell(ctx, 'moved', () =>
    inSavepoint(db, () =>
      inLanguageOf(db, congregationId, () =>
        tellMoved(
          db,
          targetId,
          moved.flatMap(event => places.get(event.id) ?? []),
          { ...ctx, timeZone, newly },
        ),
      ),
    ),
  )
  return result
}

/** Runs `fn` in the congregation's language: what a notice writes out, as when a person publishes. */
async function inLanguageOf<T>(db: TransactionClient, congregationId: number, fn: () => Promise<T>): Promise<T> {
  const locale = await localeOf(db, congregationId)
  return runWithLocale(isLocale(locale) ? locale : DEFAULT_LOCALE, fn)
}

/** A notice that fails is logged and undoes only itself, never the change it follows. */
async function tell(ctx: ChangeContext, notice: 'changed hands' | 'moved', send: () => Promise<void>) {
  await send().catch(err => {
    if (err instanceof SavepointLostError) throw err
    logger.error('repetition notice failed', { err, notice, congregationId: ctx.congregationId })
  })
}

/** Why an event that stays is changed on its own from then on: nothing of it follows its repetition any more. */
const STAYS_OWN: ReadonlySet<ChangeOutcome> = new Set<ChangeOutcome>(['left', 'late', 'end'])

/** Writes what each event does: what it stands for, and for those that follow their day, hours and name. */
async function writeEvents(
  db: TransactionClient,
  planned: PlannedEvent[],
  to: { ruleId: number; renamed: Set<number>; name: string; congregationId: number },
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
  eventKind: { generatedUntil: string | null }
}

/** The repetition changed in place, or ended the day before `from` and another started on it; answers the one in force. */
async function writeRule(
  db: TransactionClient,
  rule: StoredRule,
  values: {
    weekDay: number
    startTime: string
    endTime: string
    name: string | null
    fieldValues: RepetitionJson
    assignees: RepetitionJson
  },
  audience: Audience,
  ctx: { from: string; inPlace: boolean; congregationId: number },
): Promise<number> {
  const { from, inPlace, congregationId } = ctx
  const key = { id_congregationId: { id: rule.id, congregationId } }
  // The kind's only repetition ever shares its mark (extendTemplate): the later of the two says what was made.
  const only = (await db.recurrenceRule.count({ where: { eventKindId: rule.eventKindId, congregationId } })) === 1
  const made = only ? later(rule.generatedUntil, rule.eventKind.generatedUntil) : rule.generatedUntil
  // A mark before its first day is of nothing it made: no week of it is done.
  const generatedUntil = made != null && made < rule.validFrom ? made : weeksDone(made, rule.weekDay)
  if (inPlace) {
    await db.recurrenceRule.update({ where: key, data: { ...values, generatedUntil } })
    await writeAudience(db, { recurrenceRuleId: rule.id }, audience, congregationId)
    // Still its kind's only repetition, whose mark the job would read past it: both say the same weeks.
    if (only) {
      await db.eventTemplate.update({
        where: { id_congregationId: { id: rule.eventKindId, congregationId } },
        data: { generatedUntil },
      })
    }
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

const later = (a: string | null, b: string | null) => (a == null ? b : b == null ? a : a > b ? a : b)
