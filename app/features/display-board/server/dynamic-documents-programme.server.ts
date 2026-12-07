import type { Prisma } from '~/database/generated/client'
import { DUTY_HOLDER_SELECT, itemsPerRoom, VISIBLE_ITEM, withHolder } from '~/features/events'
import {
  asEventPart,
  asEventServicePart,
  type EventViewer,
  ITEM_KIND,
  ITEM_ROOMS,
  MIXED_ITEM_ORDER,
  PART_ITEMS,
  SCHEDULED_ITEMS,
  shownOnSchedules,
  splitItems,
} from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EXTERNAL_SPEAKER_LABEL_SELECT } from '~/shared/utils/external-speaker-label'
import { userSelect } from './dynamic-documents-roster.server'

/** A meeting's services in their order; the id settles ties, such as rows an older version wrote at 0. */

export function startOfCurrentMonth(): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), 1)
}

// A programme's parts, and its services when the document shows them, from items: one list in the programme's
// order, then each kind read as before. The parts' order is the programme page's; services, with no track nor part id,
// fall back to their position, then their id.
function programmeItems(withServices: boolean) {
  return {
    where: { ...(withServices ? SCHEDULED_ITEMS : PART_ITEMS), ...VISIBLE_ITEM },
    include: {
      ...ITEM_KIND,
      assignee: { select: userSelect },
      assistant: { select: userSelect },
      // A service's group (its text is a column): who holds it when nobody does.
      assigneeGroup: DUTY_HOLDER_SELECT.assigneeGroup,
      externalSpeaker: { select: EXTERNAL_SPEAKER_LABEL_SELECT },
      // Each room's people (parallel rooms): a part with a row per room reads as one copy per room, as copies do.
      rooms: {
        select: {
          ...ITEM_ROOMS.rooms.select,
          assignee: { select: userSelect },
          assistant: { select: userSelect },
          externalSpeaker: { select: EXTERNAL_SPEAKER_LABEL_SELECT },
        },
      },
    },
    orderBy: MIXED_ITEM_ORDER,
  } satisfies Prisma.Event$itemsArgs
}

type ProgrammeItem = Prisma.ItemGetPayload<{ include: ReturnType<typeof programmeItems>['include'] }>

/** An event read with programmeItems, as it read with its parts and services: services only where they were asked for. */
function withProgramme<E extends { items: ProgrammeItem[] }>({ items, ...event }: E, withServices: boolean) {
  const { parts, services } = splitItems(items)
  return {
    ...event,
    // A part's room rows are how its rooms are read, not part of what the document shows.
    eventParts: itemsPerRoom(parts).map(({ rooms, ...part }) => asEventPart(part)),
    eventServiceParts: withServices
      ? services.map(({ rooms, ...service }) => ({ ...asEventServicePart(service), ...withHolder(service) }))
      : undefined,
  }
}

export async function fetchProgrammeByIds(
  db: TransactionClient,
  congregationId: number,
  templateIds: number[],
  includeServices: boolean,
  viewer: EventViewer,
) {
  const fromDate = startOfCurrentMonth()

  const events = await db.event.findMany({
    where: {
      congregationId,
      templateId: { in: templateIds },
      startDate: { gte: fromDate },
      ...shownOnSchedules(viewer),
    },
    include: { template: true, items: programmeItems(includeServices) },
    orderBy: { startDate: 'asc' },
  })
  return events.map(event => withProgramme(event, includeServices))
}

export async function fetchProgrammeByKey(
  db: TransactionClient,
  congregationId: number,
  templateKey: string,
  showServices: boolean,
  viewer: EventViewer,
) {
  const fromDate = startOfCurrentMonth()

  const events = await db.event.findMany({
    where: {
      congregationId,
      template: { key: templateKey },
      startDate: { gte: fromDate },
      ...shownOnSchedules(viewer),
    },
    include: { items: programmeItems(showServices) },
    orderBy: { startDate: 'asc' },
  })
  return events.map(event => withProgramme(event, showServices))
}
