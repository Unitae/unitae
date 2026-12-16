import { AttendanceKind, parseAttendanceKind } from '~/features/events/model/attendance-kind.type'
import type { Audience } from '~/features/events/model/audience'
import { type EventKindDays, eventDatesOf, MAX_KIND_DAYS } from '~/features/events/model/event-days'
import type { EventFormatValue } from '~/features/events/model/event-format.type'
import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import { type KindHabit, kindHabit } from '~/features/events/model/kind-habit'
import { lastDayRefusal } from '~/features/events/schemas/program-edit.schema'
import { audienceRefusalMessage, newAudience, writeAudience } from '~/features/events/server/event-audience.server'
import {
  giveProgramme,
  kindTemplate,
  lockTemplates,
  TEMPLATE_INCLUDE,
  type TemplateWithRelations,
} from '~/features/events/server/give-programme.server'
import { kindHabits } from '~/features/events/server/kind-habit.queries'
import * as m from '~/i18n/paraglide/messages'
import { ConflictError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf, daysBetween, endOfDay, startOfDay } from '~/shared/utils/calendar-day'

/** Who creates, for which congregation, and the zone its days are counted in. */
export interface CreationContext {
  congregationId: number
  timezone: string
  actorId: number
}

export interface CreatedProgramme {
  id: number
  templateId: number
  day: string
}

/** The kind already has an event that day; `eventId` is that event, which the page points to. */
export class ProgrammeExistsError extends ConflictError {
  constructor(readonly eventId: number) {
    super('programme_exists')
  }
}

// The freeform template has nothing for a programme to copy, and its events are made one at a time: no programme is
// created from a system template.
const NOT_A_SYSTEM_TEMPLATE = { notIn: [...SYSTEM_TEMPLATE_KEYS] }

/**
 * When the event takes place, beyond its day: hours of a timed kind, or the last day of a whole-days one. Not given, its
 * latest repetition's hours (kindHabit) or its kind's length; blank, refused: a person cleared it.
 */
export interface CreationTiming {
  startTime?: string
  endTime?: string
  lastDay?: string
  /** « Pour qui »; its kind's default when the form says nothing of it. */
  audience?: Audience
}

const HOURS = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * « Créer un nouvel évènement »: one event of any kind the congregation plans programmes with, on that day, at the
 * hours given or its kind's, or from that day to the last day given or its kind's own length, with its
 * kind's schedules. Hours that are wrong or cleared are refused under their field as « Autre évènement »'s are, and a
 * last day as « Modifier la réunion »'s is (lastDayRefusal, and 31 days at most): never replaced by the kind's. A day the
 * kind already has an event on is refused, naming that event for the page to point to (« Voir cet évènement »): never a
 * second one, and never one filled here — a meeting created ahead without its programme offers « Créer le programme » on
 * its own page. The event belongs to no repetition: when the job reaches that day, it counts as a repetition's occurrence
 * only at that repetition's exact hours.
 */
export async function createProgrammeOnDay(
  db: TransactionClient,
  input: { templateId: number; day: string; format?: EventFormatValue | null } & CreationTiming,
  ctx: CreationContext,
): Promise<CreatedProgramme> {
  // Read once its row is held: counted for the averages meanwhile, it is seen counted.
  await lockTemplates(db, [input.templateId], ctx.congregationId)
  const loaded = await db.eventTemplate.findFirst({
    where: { id: input.templateId, congregationId: ctx.congregationId, key: NOT_A_SYSTEM_TEMPLATE },
    include: TEMPLATE_INCLUDE,
  })
  const template: TemplateWithRelations | null = loaded && kindTemplate(loaded)
  if (!template || !loaded) throw new NotFoundError('EventTemplate', input.templateId)
  const today = dayOf(new Date(), ctx.timezone)
  const habit = (await kindHabits(db, [template.id], { congregationId: ctx.congregationId, today })).get(template.id)
  const dates = datesOf(template, habit ?? kindHabit([], today), loaded.attendanceKind, input, ctx.timezone)
  const audience = await newAudience(
    db,
    input.audience,
    { id: template.id, attendanceKind: loaded.attendanceKind },
    ctx.congregationId,
  )
  if ('refused' in audience) throw new ValidationError('audience', audienceRefusalMessage(audience.refused))
  await refuseSecondOnDay(db, template.id, input.day, ctx)
  return createProgramme(
    db,
    template,
    input.day,
    { ...dates, audience: audience.audience, format: input.format ?? null },
    ctx,
  )
}

/**
 * Refuses a second event of the kind on `day` (a local day), naming the one it has for the page to point to: the one
 * holding a programme first, else the first. Run once the kind's row is held (lockTemplates).
 */
export async function refuseSecondOnDay(
  db: TransactionClient,
  templateId: number,
  day: string,
  ctx: CreationContext,
): Promise<void> {
  const sameDay = await db.event.findMany({
    where: {
      congregationId: ctx.congregationId,
      templateId,
      startDate: { gte: startOfDay(day, ctx.timezone), lte: endOfDay(day, ctx.timezone) },
    },
    select: { id: true, _count: { select: { items: true } } },
    orderBy: { id: 'asc' },
  })
  const existing = sameDay.find(event => (event._count?.items ?? 0) > 0) ?? sameDay[0]
  if (existing) throw new ProgrammeExistsError(existing.id)
}

/** Refuses hours that are not `HH:MM`, or that end before they start, under their field. */
export function refuseWrongHours(startTime: string, endTime: string): void {
  if (!HOURS.test(startTime)) throw new ValidationError('startTime', m.programs_new_error_time())
  if (!HOURS.test(endTime)) throw new ValidationError('endTime', m.programs_new_error_time())
  if (endTime <= startTime) throw new ValidationError('endTime', m.programs_new_error_end_before_start())
}

/** The event's dates from its kind and what the form gives beyond it; refused with the field named. */
function datesOf(
  template: TemplateWithRelations,
  habit: KindHabit,
  attendanceKind: string | null | undefined,
  input: { day: string } & CreationTiming,
  timeZone: string,
): { startDate: Date; endDate: Date; allDay: boolean } {
  const { day } = input
  // The hours are the kind's habit (its repetitions), never its own columns: a whole-day kind has none to read.
  const kind: EventKindDays = {
    wholeDays: template.wholeDays,
    durationDays: template.durationDays,
    startTime: habit.startTime,
    endTime: habit.endTime,
  }
  if (template.wholeDays) {
    const { lastDay } = input
    if (lastDay == null) return eventDatesOf(kind, day, timeZone)
    const counted = parseAttendanceKind(attendanceKind ?? '') !== AttendanceKind.None
    const refused =
      lastDayRefusal(day, lastDay === '' ? undefined : lastDay, counted) ??
      (daysBetween(day, lastDay) + 1 > MAX_KIND_DAYS ? m.programs_new_last_day_too_long({ max: MAX_KIND_DAYS }) : null)
    if (refused != null) throw new ValidationError('lastDay', refused)
    return eventDatesOf(kind, day, timeZone, lastDay)
  }
  const startTime = input.startTime ?? habit.startTime
  const endTime = input.endTime ?? habit.endTime
  refuseWrongHours(startTime, endTime)
  return eventDatesOf({ ...kind, startTime, endTime }, day, timeZone)
}

/** One programme from its template: the event at its dates, with its parts and services. */
async function createProgramme(
  db: TransactionClient,
  template: TemplateWithRelations,
  day: string,
  {
    audience,
    format,
    ...dates
  }: { startDate: Date; endDate: Date; allDay: boolean; audience: Audience; format: EventFormatValue | null },
  ctx: CreationContext,
): Promise<CreatedProgramme> {
  const event = await db.event.create({
    data: {
      name: template.name,
      ...dates,
      format,
      templateId: template.id,
      createdById: ctx.actorId,
      // Private from the start; who it is for is written next, in the same transaction.
      restricted: audience.restricted,
      congregationId: ctx.congregationId,
    },
  })
  await writeAudience(db, { eventId: event.id }, audience, ctx.congregationId)
  return giveProgramme(db, template, event.id, day, ctx)
}
