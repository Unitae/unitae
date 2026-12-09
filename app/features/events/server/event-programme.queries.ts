import { DUTY_HOLDER_SELECT, withDuty } from '~/features/events/model/duty-holder'
import { asItsMainRoom } from '~/features/events/model/part-rooms'
import { TEMPLATE_PROGRAMME_COUNT } from '~/features/events/server/give-programme.server'
import {
  asEventPart,
  asEventServicePart,
  PART_ITEM_ORDER,
  PART_ITEMS,
  SERVICE_ITEM_ORDER,
  SERVICE_ITEMS,
} from '~/features/events/server/item-projection.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { programmeTotals } from './template-item-reads.server'

export async function getEventProgramme(db: TransactionClient, eventId: number, congregationId: number) {
  // With the counts of its template, which say whether an empty event waits for its programme (isAwaitingProgramme),
  // and the status of each of its schedules, as the page shows a reader only those they may see (maySeeSchedule).
  const event = await db.event.findFirst({
    where: { id: eventId, congregationId },
    include: {
      template: { include: TEMPLATE_PROGRAMME_COUNT },
      schedules: {
        select: {
          id: true,
          kind: true,
          status: true,
          name: true,
          key: true,
          scheduleTemplate: { select: { responsibleRoleId: true } },
        },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
      },
    },
  })
  if (!event) return null
  // One query at a time: the transaction client runs one query at a time.
  const parts = await db.item.findMany({
    where: { eventId, congregationId, ...PART_ITEMS },
    include: {
      assignee: true,
      assistant: true,
      // archivedAt and the congregation: a speaker retired after being planned is flagged on the programme.
      externalSpeaker: { include: { speakerCongregation: { select: { name: true } } } },
      // Read live rather than denormalized: an improved wording should reach assignments that already exist.
      preset: true,
      // Its rooms' people (parallel rooms): one line per part reads its main room (asItsMainRoom).
      rooms: {
        include: {
          assignee: true,
          assistant: true,
          externalSpeaker: { include: { speakerCongregation: { select: { name: true } } } },
          room: { select: { key: true } },
        },
      },
    },
    orderBy: PART_ITEM_ORDER,
  })
  const services = await db.item.findMany({
    where: { eventId, congregationId, ...SERVICE_ITEMS },
    include: { assignee: true, assigneeGroup: DUTY_HOLDER_SELECT.assigneeGroup },
    orderBy: SERVICE_ITEM_ORDER,
  })
  // The page reads its template's counts as one total, its schedule templates' together.
  return {
    ...event,
    template: programmeTotals(event.template),
    eventParts: parts.map(part => asEventPart(asItsMainRoom(part))),
    eventServiceParts: services.map(service => ({ ...asEventServicePart(service), ...withDuty(service) })),
  }
}
