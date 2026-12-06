import { withScope } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { type AssignmentChangeType, PROGRAMME_ASSIGNMENT_TYPE } from './notifications.server'
import { buildAssignmentContext, notifyAssignment } from './notify-assignment.server'
import type { NotifyTarget } from './release-notifications.server'

const logger = createLogger('event-status')

export type ReleaseNotificationContext = {
  locale: string
  timezone: string
}

type NoticeEvent = { id: number; name: string; startDate: Date; templateId: number | null }

/** « vous êtes assigné » to every target of a publication, after its transaction committed (fireAssignmentNotices). */
export function fireReleaseNotifications(
  event: NoticeEvent,
  targets: NotifyTarget[],
  congregationId: number,
  actorId: number,
  ctx: ReleaseNotificationContext,
): Promise<void> {
  return fireAssignmentNotices(event, targets, congregationId, actorId, ctx, PROGRAMME_ASSIGNMENT_TYPE.assigned)
}

/** « Attribution annulée » to every target of a published schedule deleted, after it committed (D41). */
export function fireCancellationNotifications(
  event: NoticeEvent,
  targets: NotifyTarget[],
  congregationId: number,
  actorId: number,
  ctx: ReleaseNotificationContext,
): Promise<void> {
  return fireAssignmentNotices(event, targets, congregationId, actorId, ctx, PROGRAMME_ASSIGNMENT_TYPE.unassigned)
}

// Fires one assignment notice of this type for every target. Runs OUTSIDE the
// writing tx and opens a fresh withScope per target so a single failure is
// isolated — neither pollutes another notify's tx nor affects the write
// itself, which has already committed by this point.
async function fireAssignmentNotices(
  event: NoticeEvent,
  targets: NotifyTarget[],
  congregationId: number,
  actorId: number,
  ctx: ReleaseNotificationContext,
  type: AssignmentChangeType,
): Promise<void> {
  if (targets.length === 0) return

  const ctxBase = buildAssignmentContext({
    event: {
      id: event.id,
      name: event.name,
      startDate: event.startDate,
      templateId: event.templateId,
    },
    assignmentName: '',
    entityType: 'Item',
    entityId: 0,
    congregationId,
    actorId,
    locale: ctx.locale,
    timezone: ctx.timezone,
  })

  for (const target of targets) {
    try {
      await withScope(congregationId, tx =>
        notifyAssignment(
          tx,
          {
            ...ctxBase,
            entityType: target.entityType,
            entityId: target.entityId,
            assignmentName: target.assignmentName,
            ...(target.room != null && { room: target.room }),
          },
          { type, memberId: target.memberId, role: target.role, group: target.group },
        ),
      )
    } catch (err) {
      logger.error('assignment notification enqueue failed', {
        type,
        eventId: event.id,
        congregationId,
        memberId: target.memberId,
        entityType: target.entityType,
        entityId: target.entityId,
        role: target.role,
        err,
      })
    }
  }
}
