import { isSystemTemplate } from '~/features/events/model/event-template.type'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { assignmentsGoing, countedEvents, rulesGoing } from '~/features/events/server/kind-deletion.queries'
import { cancelPendingAssignmentNotices } from '~/features/events/server/pending-notices.server'
import { deleteTemplateScheduleTemplates } from '~/features/events/server/schedule-templates.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'

const logger = createLogger('delete-template')

export type DeleteTemplateResult =
  | { ok: true; name: string }
  | { ok: false; reason: 'not-found' | 'system' }
  | { ok: false; reason: 'counted'; eventCount: number }

interface DeleteContext {
  congregationId: number
  actorId: number
  timeZone: string
  now: Date
}

/**
 * Deletes an event kind with its events and their schedules, past ones and those changed on their own included, its
 * repetitions, and the schedule templates only it uses (spec D67, D79). An event with attendance counts keeps it: counts
 * are never taken with a programme. A built-in kind backs a domain concept looked up by key and stays. The people of
 * published assignments to come are told of their dates (tellCancelled).
 *
 * The kind's row is locked before its events', the order of every path that writes both, and its events before their
 * counts are read: one entered meanwhile waits for this, or is seen by it.
 */
export async function deleteTemplate(
  db: TransactionClient,
  templateId: number,
  ctx: DeleteContext,
): Promise<DeleteTemplateResult> {
  const { congregationId, actorId, timeZone, now } = ctx
  const where = { id: templateId, congregationId }
  if ((await db.eventTemplate.count({ where })) === 0) return { ok: false, reason: 'not-found' }
  await lockTemplates(db, [templateId], congregationId)
  const template = await db.eventTemplate.findFirst({ where, select: { key: true, name: true } })
  if (!template) return { ok: false, reason: 'not-found' }
  if (isSystemTemplate(template.key)) return { ok: false, reason: 'system' }
  await db.$queryRaw`SELECT "id" FROM "Event" WHERE "templateId" = ${templateId} AND "congregationId" = ${congregationId} ORDER BY "id" FOR UPDATE`
  // A count already there is written again without touching its event: its own row is locked too.
  await db.$queryRaw`SELECT a."id" FROM "Attendance" a JOIN "Event" e ON e."id" = a."eventId" WHERE e."templateId" = ${templateId} AND a."congregationId" = ${congregationId} ORDER BY a."id" FOR UPDATE OF a`
  const eventCount = await countedEvents(db, templateId, congregationId)
  if (eventCount > 0) return { ok: false, reason: 'counted', eventCount }

  const rules = await rulesGoing(db, templateId, ctx)
  const assignments = await assignmentsGoing(db, templateId, ctx)
  const gone = await deleteEvents(db, templateId, ctx)
  // Loaded when it runs: the feature's barrel exports this, and the registry notify reads is built from that barrel.
  const { forgetAnnounced, tellCancelled } = await import('~/features/events/server/cancelled-notices.server')
  await forgetAnnounced(db, rules.ids, congregationId)
  await inSavepoint(db, () =>
    tellCancelled(
      db,
      {
        entityType: 'EventTemplate',
        entityId: templateId,
        eventName: template.name,
        rules: rules.ids,
      },
      { assignments, itemIds: gone.itemIds },
      { congregationId, actorId, timeZone },
    ),
  ).catch(err => {
    // What fails before anyone's own notice is logged, and undoes the notices, never the deletion they follow.
    if (err instanceof SavepointLostError) throw err
    logger.error('cancelled notice failed', { err, congregationId, templateId })
  })
  // Its repetitions, questions, links to schedule templates and roles cascade from it. Its schedule templates do not (an
  // event kind's suggestions are meant to be shared): the ones only it suggests are deleted with it.
  const { boardDocuments } = await deleteTemplateScheduleTemplates(db, templateId, congregationId)
  await db.eventTemplate.delete({ where: { id_congregationId: where } })
  audit({
    action: AuditAction.TemplateDeleted,
    congregationId,
    actorId,
    entityType: 'EventTemplate',
    entityId: templateId,
    metadata: {
      name: template.name,
      ...(gone.coming > 0 && { coming: gone.coming }),
      ...(gone.past > 0 && { past: gone.past }),
      ...(rules.rows > 0 && { repetitions: rules.rows }),
      // The board documents moved onto its schedule templates' schedules (6c), when any chose them.
      ...(boardDocuments.length > 0 && { boardDocuments }),
    },
  })
  return { ok: true, name: template.name }
}

/** Deletes a kind's events with their schedules, and the notices still waiting for their assignments. */
async function deleteEvents(db: TransactionClient, templateId: number, { congregationId, now }: DeleteContext) {
  const of = { templateId, congregationId }
  const items = await db.item.findMany({ where: { event: of, congregationId }, select: { id: true } })
  const itemIds = items.map(item => item.id)
  await cancelPendingAssignmentNotices(db, congregationId, itemIds)
  const past = await db.event.count({ where: { ...of, startDate: { lt: now } } })
  const { count } = await db.event.deleteMany({ where: of })
  return { past, coming: count - past, itemIds }
}
