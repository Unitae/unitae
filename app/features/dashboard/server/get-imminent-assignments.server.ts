import { resolveProgrammeLink } from '~/features/display-board/index.server'
import { VISIBLE_ITEM } from '~/features/events'
import {
  PART_HELD_BY,
  PART_ITEMS,
  PART_ITEMS_BY_DATE,
  SERVICE_ITEMS,
  SERVICE_ITEMS_BY_DATE,
} from '~/features/events/index.server'
import { THREE_DAYS_MS } from '~/shared/constants/limits'
import type { TransactionClient } from '~/shared/infra/db.server'

export interface ImminentAssignment {
  name: string
  eventName: string
  eventStartDate: Date
  /** The board's link; null for a viewer without the board's right (the loader decides). */
  link: string | null
}

export interface ImminentAssignments {
  part: ImminentAssignment | null
  service: ImminentAssignment | null
}

/**
 * The viewer's soonest part and soonest service in the next three days, for the reminders of « À traiter ». Every
 * event counts, whatever its type: « Prochaine réunion » shows counted meetings only, the reminders
 * do not follow it. Drafts stay out: the items read are those of published schedules (VISIBLE_ITEM).
 */
export async function getImminentAssignments(
  db: TransactionClient,
  userId: number,
  congregationId: number,
  now: Date = new Date(),
): Promise<ImminentAssignments> {
  // An event of whole days stays until its last day is over, as in « Mes prochaines attributions ».
  const event = {
    startDate: { lte: new Date(now.getTime() + THREE_DAYS_MS) },
    OR: [{ startDate: { gte: now } }, { allDay: true, endDate: { gte: now } }],
  }
  const select = {
    id: true,
    name: true,
    event: { select: { id: true, templateId: true, name: true, startDate: true } },
  }

  // One query at a time: the transaction client runs one query at a time.
  const part = await db.item.findFirst({
    // Found by the room that holds them (parallel rooms).
    where: { ...PART_ITEMS, ...VISIBLE_ITEM, ...PART_HELD_BY(userId), event },
    select,
    orderBy: PART_ITEMS_BY_DATE,
  })
  const service = await db.item.findFirst({
    where: { ...SERVICE_ITEMS, ...VISIBLE_ITEM, assigneeId: userId, event },
    select,
    orderBy: SERVICE_ITEMS_BY_DATE,
  })

  // Each by its item, as a notice is: a board document choosing its schedules shows a part or a duty, not both, so
  // a part and a duty of one event may lead to different documents, and their links are not shared.
  const reminder = async (row: typeof part): Promise<ImminentAssignment | null> =>
    row && {
      name: row.name,
      eventName: row.event.name,
      eventStartDate: row.event.startDate,
      link: await resolveProgrammeLink(
        db,
        { id: row.event.id, templateId: row.event.templateId },
        congregationId,
        row.id,
      ),
    }

  const partReminder = await reminder(part)
  const serviceReminder = await reminder(service)
  return { part: partReminder, service: serviceReminder }
}
