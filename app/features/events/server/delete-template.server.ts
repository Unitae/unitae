import { isSystemTemplate } from '~/features/events/model/event-template.type'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { deleteTemplateScheduleTemplates } from '~/features/events/server/schedule-templates.server'
import { UNTOUCHED_EVENT } from '~/features/events/server/untouched-event-filter'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

export type DeleteTemplateResult =
  | { ok: true; name: string }
  | { ok: false; reason: 'not-found' | 'system' }
  | { ok: false; reason: 'in-use'; eventCount: number }

export async function deleteTemplate(
  db: TransactionClient,
  templateId: number,
  congregationId: number,
  actorId: number,
): Promise<DeleteTemplateResult> {
  const template = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    select: { key: true, name: true, _count: { select: { events: { where: { NOT: UNTOUCHED_EVENT } } } } },
  })
  if (!template) return { ok: false, reason: 'not-found' }

  // The system template (freeform) backs a domain concept looked up by key at runtime: createFreeformEvent finds it.
  // Same guard as updateTemplate / duplicateTemplate.
  if (isSystemTemplate(template.key)) return { ok: false, reason: 'system' }

  // Event.templateId is ON DELETE SET NULL: deleting a template still linked to
  // events would orphan them (templateId → NULL), and downstream queries that
  // filter on template.key silently drop null-template rows — the exact bug the
  // 20260720* migration series had to repair. Refuse rather than orphan.
  if (template._count.events > 0) return { ok: false, reason: 'in-use', eventCount: template._count.events }

  // The template's row is locked before its meetings', the order of every path that writes both.
  await lockTemplates(db, [templateId], congregationId)
  // The untouched events go first, or they would be orphaned like any other event. Then parts, serviceParts,
  // responsibles and their allowed-role rows all cascade (onDelete: Cascade) from the template FK. Its schedule templates
  // do not (an event kind's suggestions are meant to be shared): the ones only it suggests are deleted with it.
  await db.event.deleteMany({ where: { templateId, congregationId, ...UNTOUCHED_EVENT } })
  const { boardDocuments } = await deleteTemplateScheduleTemplates(db, templateId, congregationId)
  await db.eventTemplate.delete({
    where: { id_congregationId: { id: templateId, congregationId } },
  })
  audit({
    action: AuditAction.TemplateDeleted,
    congregationId,
    actorId,
    entityType: 'EventTemplate',
    entityId: templateId,
    // The board documents moved onto its schedule templates' schedules (6c), when any chose them.
    metadata: { name: template.name, ...(boardDocuments.length > 0 && { boardDocuments }) },
  })

  return { ok: true, name: template.name }
}
