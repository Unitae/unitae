import { resolveProgrammeLink } from '~/features/display-board/index.server'
import { VISIBLE_ITEM } from '~/features/events'
import {
  PART_HELD_BY,
  PART_ITEMS,
  PART_TIE_BREAK,
  SERVICE_ITEMS,
  SERVICE_ITEMS_BY_DATE,
} from '~/features/events/index.server'
import { THREE_DAYS_MS } from '~/shared/constants/limits'
import type { TransactionClient } from '~/shared/infra/db.server'

export interface ImminentAssignment {
  name: string
  eventName: string
  eventStartDate: Date
  link: string
}

export interface ImminentAssignments {
  part: ImminentAssignment | null
  service: ImminentAssignment | null
}

/**
 * The viewer's soonest part and soonest service in the next three days, for the reminders of « À traiter ». Every
 * event counts, whatever its type (user, 2026-11-30): « Prochaine réunion » shows counted meetings only, the reminders
 * do not follow it. Drafts stay out: the items read are those of published schedules (VISIBLE_ITEM, D46).
 */
export async function getImminentAssignments(
  db: TransactionClient,
  userId: number,
  congregationId: number,
  now: Date = new Date(),
): Promise<ImminentAssignments> {
  const event = { startDate: { gte: now, lte: new Date(now.getTime() + THREE_DAYS_MS) } }
  const select = { name: true, event: { select: { id: true, templateId: true, name: true, startDate: true } } }

  const [part, service] = await Promise.all([
    db.item.findFirst({
      // Found by the room that holds them (parallel rooms).
      where: { ...PART_ITEMS, ...VISIBLE_ITEM, ...PART_HELD_BY(userId), event },
      select,
      orderBy: [{ event: { startDate: 'asc' } }, { order: 'asc' }, ...PART_TIE_BREAK],
    }),
    db.item.findFirst({
      where: { ...SERVICE_ITEMS, ...VISIBLE_ITEM, assigneeId: userId, event },
      select,
      orderBy: SERVICE_ITEMS_BY_DATE,
    }),
  ])

  const reminder = async (row: typeof part): Promise<ImminentAssignment | null> =>
    row && {
      name: row.name,
      eventName: row.event.name,
      eventStartDate: row.event.startDate,
      link: await resolveProgrammeLink(db, { id: row.event.id, templateId: row.event.templateId }, congregationId),
    }

  const [partReminder, serviceReminder] = await Promise.all([reminder(part), reminder(service)])
  return { part: partReminder, service: serviceReminder }
}
