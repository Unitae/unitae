import type { Prisma } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import {
  type EventsListConfig,
  type EventsListEvent,
  type EventsListPlan,
  eventsListWindow,
  planEventsList,
} from '~/features/display-board/model/events-list-sheet'
import { type EventViewer, visibleTo } from '~/features/events/index.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'

// The « Liste d’évènements » data (spec event-documents §4.1). Members see events through their published schedules
// only (D46), and a kind's answers only through its own questions marked as shown on documents (D15).

export interface EventsListDocument {
  type: typeof DynamicType.EventsList
  plan: EventsListPlan
}

async function timezoneOf(db: TransactionClient, congregationId: number): Promise<string> {
  const { timezone } = await db.congregation.findFirstOrThrow({
    where: { id: congregationId },
    select: { timezone: true },
  })
  return timezone
}

/** The events the document lists: its kinds, in its window, visible to members (D46) and to this reader (D35). */
function eventsListWhere(
  config: EventsListConfig,
  congregationId: number,
  now: Date,
  timeZone: string,
  viewer: EventViewer,
): Prisma.EventWhereInput {
  const { start, end } = eventsListWindow(now, timeZone, config.horizon)
  return {
    congregationId,
    templateId: { in: config.kinds },
    // An event still under way on its first or last day counts, as a whole-day one does.
    endDate: { gte: start },
    ...(end == null ? {} : { startDate: { lt: end } }),
    ...visibleTo(viewer),
  }
}

/** The document as the board and its PDF show it, from today on, as of `now`, in the congregation's zone. */
export async function eventsListDocument(
  db: TransactionClient,
  congregationId: number,
  config: EventsListConfig,
  now: Date,
  locale: string,
  viewer: EventViewer,
): Promise<EventsListDocument> {
  const timeZone = await timezoneOf(db, congregationId)
  const rows = await db.event.findMany({
    where: eventsListWhere(config, congregationId, now, timeZone, viewer),
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      startDate: true,
      endDate: true,
      allDay: true,
      restricted: true,
      templateId: true,
      template: { select: { name: true } },
      fieldValues: {
        where: { field: { showOnDocuments: true } },
        select: {
          value: true,
          field: { select: { id: true, name: true, type: true, order: true, eventKindId: true } },
          member: { select: { id: true, firstname: true, lastname: true, anonymizedAt: true } },
        },
      },
    },
  })

  const events: EventsListEvent[] = []
  for (const row of rows) {
    // The query keeps the chosen kinds only: a row always has its kind.
    if (row.templateId == null || row.template == null) continue
    const kindId = row.templateId
    events.push({
      id: row.id,
      name: row.name,
      kindId,
      kindName: row.template.name,
      startDate: row.startDate,
      endDate: row.endDate,
      allDay: row.allDay,
      restricted: row.restricted,
      // Answers to another kind's questions stay stored after « Changer le type »: only this kind's are shown.
      answers: row.fieldValues
        .filter(answer => answer.field.eventKindId === kindId)
        .sort((a, b) => a.field.order - b.field.order || a.field.id - b.field.id)
        .map(answer => ({
          label: answer.field.name,
          type: answer.field.type,
          value: answer.value,
          member: answer.member,
        })),
    })
  }

  return { type: DynamicType.EventsList, plan: planEventsList(events, config, { timeZone, locale }) }
}

function maxDate(...dates: (Date | null | undefined)[]): Date | null {
  const valid = dates.filter((date): date is Date => date instanceof Date)
  if (valid.length === 0) return null
  return valid.reduce((latest, date) => (date.getTime() > latest.getTime() ? date : latest))
}

/**
 * When the document last changed, for « mis à jour » and the notices to its readers: its events, their schedules, and
 * the answers to the questions it shows.
 */
export async function eventsListVersion(
  db: TransactionClient,
  congregationId: number,
  config: EventsListConfig,
  now: Date,
  viewer: EventViewer,
): Promise<Date | null> {
  const where = eventsListWhere(config, congregationId, now, await timezoneOf(db, congregationId), viewer)
  const [event, schedule, answer] = await Promise.all([
    db.event.findFirst({ where, orderBy: { updatedAt: 'desc' }, select: { updatedAt: true } }),
    db.schedule.findFirst({
      where: { congregationId, event: where },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    }),
    db.eventFieldValue.findFirst({
      where: {
        congregationId,
        field: { showOnDocuments: true, eventKindId: { in: config.kinds } },
        event: where,
      },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    }),
  ])
  return maxDate(event?.updatedAt, schedule?.updatedAt, answer?.updatedAt)
}

/** The card's line on the board: how many events the document lists, or nothing when it lists none. */
export async function eventsListPreview(
  db: TransactionClient,
  congregationId: number,
  config: EventsListConfig,
  now: Date,
  viewer: EventViewer,
): Promise<string | null> {
  const count = await db.event.count({
    where: eventsListWhere(config, congregationId, now, await timezoneOf(db, congregationId), viewer),
  })
  return count > 0 ? m.board_events_list_preview({ count }) : null
}
