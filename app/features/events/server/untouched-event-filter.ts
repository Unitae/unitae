import type { Prisma } from '~/database/generated/client'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import type { UntouchedState } from '~/features/events/model/untouched-event'

/**
 * An untouched event (spec §5.1a): created by the recurring-events job (origin « job »), with no attendance, not
 * changed on its own (D21), and nothing it holds changed by a person — the database keeps that mark, contentChangedAt
 * (plan T13), from the untouched_events migration on, which marked every event then holding something. They are the
 * only events that move with their repetition by themselves, or go with their kind. Not its author: deleting an account clears the author of what it
 * made, which must never turn into something a kind may move or delete. isUntouched is the same test for an event
 * already read.
 */
export const UNTOUCHED_EVENT = {
  origin: EventOrigin.Job,
  attendance: { is: null },
  changedOnce: false,
  contentChangedAt: null,
  // Every field isUntouched reads, each an Event column: a typo, a column gone or a field added to one alone fails
  // typecheck. Their values are tied by untouched-event-filter.integration.test.ts.
} satisfies Required<Pick<Prisma.EventWhereInput, keyof UntouchedState>>
