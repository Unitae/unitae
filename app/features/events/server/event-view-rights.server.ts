import { ScheduleKind } from '~/features/events/model/schedule.type'
import { publishActionsFor } from '~/features/events/server/event-publishing.server'
import {
  canChangeEvent,
  canDeleteEvent,
  canFillSchedule,
  canPublishEvent,
} from '~/features/events/server/schedule-rights.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { Permission } from '~/shared/types/permission'

/** What the event page's actions are allowed, for one reader, as the page's routes each check them. */
export interface EventViewRights {
  /** canChangeEvent: change the event and open its editor. */
  canEdit: boolean
  /** canDeleteEvent. */
  canDelete: boolean
  /** canPublishEvent: publish or unpublish the event as a whole. */
  canPublish: boolean
  /** canFillSchedule for the programme. */
  canAssign: boolean
  /** canFillSchedule for the duties, the event's own (a service of no schedule); see `fillable` for each duties schedule. */
  canAssignService: boolean
  /** The duties schedules the reader fills, each by its own responsible. */
  fillable: Set<number>
  /** What « Tout publier » and « Tout retirer » offer on this event (publishActionsFor). */
  actions: { canRelease: boolean; canUnrelease: boolean }
}

/**
 * The rights the event page shows and its actions are checked against, for the reader: each one answered by the rule
 * its route checks (the rights functions of schedule-rights), once per duties schedule for `fillable`. The same
 * answers however the page lays them out.
 */
export async function eventViewRights(
  db: TransactionClient,
  can: (permission: Permission) => boolean,
  userId: number,
  event: { id: number; templateId: number | null; schedules: { id: number; kind: string }[] },
  congregationId: number,
): Promise<EventViewRights> {
  const fill = (kind: 'part' | 'service') => canFillSchedule(db, can, userId, event, kind, congregationId)
  // One query at a time: the transaction client runs one query at a time.
  const canEdit = await canChangeEvent(db, can, userId, event, congregationId)
  const canDelete = await canDeleteEvent(db, can, userId, event, congregationId)
  const canPublish = await canPublishEvent(db, can, userId, event, congregationId)
  const canAssign = await fill('part')
  const canAssignService = await fill('service')
  // Each duties schedule is filled by its own responsible (a meeting may hold several, one per template its kind
  // uses): asked of each, by its id.
  const duties = event.schedules.filter(schedule => schedule.kind === ScheduleKind.Duty)
  const fillable = new Set<number>()
  for (const schedule of duties) {
    if (await canFillSchedule(db, can, userId, event, 'service', congregationId, schedule.id)) {
      fillable.add(schedule.id)
    }
  }
  const actions = (await publishActionsFor(db, can, userId, [event], congregationId)).get(event.id) ?? {
    canRelease: false,
    canUnrelease: false,
  }
  return { canEdit, canDelete, canPublish, canAssign, canAssignService, fillable, actions }
}
