import { type Audience, FOR_EVERYONE } from '~/features/events/model/audience'
import { eventDatesOf, MAX_KIND_DAYS } from '~/features/events/model/event-days'
import type { EventFormatValue } from '~/features/events/model/event-format.type'
import { lastDayRefusal } from '~/features/events/schemas/program-edit.schema'
import { audienceRefusal, audienceRefusalMessage, writeAudience } from '~/features/events/server/event-audience.server'
import { createFreeformEvent } from '~/features/events/server/event-record.server'
import * as m from '~/i18n/paraglide/messages'
import { ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { daysBetween } from '~/shared/utils/calendar-day'

/**
 * « Autre évènement »: a few hours on its day, or whole days from its first day to its last (never counted). The
 * hours are read only when `wholeDays` is false; the last day only when it is true.
 */
export interface FreeformInput {
  name: string
  day: string
  wholeDays: boolean
  startTime?: string
  endTime?: string
  lastDay?: string
  /** « Pour qui »; everyone when the form says nothing of it. */
  audience?: Audience
  /** « Format », null (or none) for not set. */
  format?: EventFormatValue | null
}

export interface FreeformContext {
  congregationId: number
  timezone: string
  actorId: number
}

/** Whole days read from the first day's start to the last day's end: the kind's own length is not used. */
const WHOLE_DAYS = { wholeDays: true, durationDays: 1, startTime: '', endTime: '' } as const

/**
 * Creates « Autre évènement » at the hours given, or over whole days. The last day, when sent, is the first day when
 * none is; it is never before the first day, and at most MAX_KIND_DAYS days in all (the edit form's rules, lastDayRefusal).
 * Refused with the field named, creating nothing.
 */
export async function createFreeformProgramme(
  db: TransactionClient,
  input: FreeformInput,
  ctx: FreeformContext,
): Promise<{ id: number }> {
  const { day } = input
  const kind = input.wholeDays
    ? WHOLE_DAYS
    : { wholeDays: false, durationDays: 1, startTime: input.startTime ?? '', endTime: input.endTime ?? '' }
  const lastDay = input.wholeDays ? (input.lastDay ?? day) : undefined
  if (lastDay != null) {
    const refused =
      lastDayRefusal(day, lastDay, false) ??
      (daysBetween(day, lastDay) + 1 > MAX_KIND_DAYS ? m.programs_new_last_day_too_long({ max: MAX_KIND_DAYS }) : null)
    if (refused != null) throw new ValidationError('lastDay', refused)
  }
  const { startDate, endDate, allDay } = eventDatesOf(kind, day, ctx.timezone, lastDay)
  const audience = input.audience ?? FOR_EVERYONE
  // Counted nowhere: only who it names is checked.
  const unfit = await audienceRefusal(db, audience, FOR_EVERYONE, 'none', ctx.congregationId)
  if (unfit != null) throw new ValidationError('audience', audienceRefusalMessage(unfit))
  const event = await createFreeformEvent(db, {
    name: input.name,
    startDate,
    endDate,
    allDay,
    restricted: audience.restricted,
    format: input.format ?? null,
    createdById: ctx.actorId,
    congregationId: ctx.congregationId,
  })
  await writeAudience(db, { eventId: event.id }, audience, ctx.congregationId)
  return { id: event.id }
}
