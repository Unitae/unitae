import { PART_ITEMS, SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// The reads the event page and its side panels make beyond the programme itself. Reads only.

/** The schedules of an event with the schedule template each was made from, and that template's name. */
export function scheduleTemplatesOfEvent(db: TransactionClient, eventId: number, congregationId: number) {
  return db.schedule.findMany({
    where: { eventId, congregationId },
    select: { id: true, scheduleTemplateId: true, scheduleTemplate: { select: { name: true } } },
  })
}

/** An event's id and the type it was made from, or null when the congregation holds no such event. */
export function eventTypeRef(db: TransactionClient, eventId: number, congregationId: number) {
  return db.event.findFirst({
    where: { id: eventId, congregationId },
    select: { id: true, templateId: true },
  })
}

/** A part of an event, by its name and section, when the congregation holds it. */
export function slotPartOf(db: TransactionClient, partId: number, congregationId: number) {
  return db.item.findFirst({
    where: { id: partId, congregationId, ...PART_ITEMS },
    select: { name: true, section: true },
  })
}

/** A service of an event, by its name, when the congregation holds it. */
export function slotServiceOf(db: TransactionClient, serviceId: number, congregationId: number) {
  return db.item.findFirst({
    where: { id: serviceId, congregationId, ...SERVICE_ITEMS },
    select: { name: true },
  })
}
