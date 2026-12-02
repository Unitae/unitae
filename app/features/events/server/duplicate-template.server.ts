import { isSystemTemplate } from '~/features/events/model/event-template.type'
import * as m from '~/i18n/paraglide/messages'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * « Dupliquer » on a meeting type: another type using the same schedule templates, in their order, not copies of them
 * (user, 2026-11-27), each one in the event form or not as there (D59). Its meetings get the same items, and what
 * « Modèles de planning » changes in a template reaches both types. Its own fields and its questions (no answers) are
 * copied; its name says it is a copy.
 */
export async function duplicateTemplate(
  db: TransactionClient,
  templateId: number,
  congregationId: number,
  actorId: number,
) {
  const source = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    include: {
      scheduleTemplates: {
        orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
        select: { scheduleTemplateId: true, order: true, inForm: true },
      },
      fields: {
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: { name: true, type: true, options: true, order: true, showOnDocuments: true },
      },
    },
  })
  if (!source) return null

  // System templates are looked up by key at runtime — duplicating them just
  // clutters the list with an untethered `-copy-<ts>` row. The UI hides the
  // Duplicate button; this is the server-side match.
  if (isSystemTemplate(source.key)) return null

  const duplicated = await db.eventTemplate.create({
    data: {
      name: m.events_template_copy_name({ name: source.name }),
      key: `${source.key}-copy-${Date.now()}`,
      description: source.description,
      // Its repetitions are not copied, nor the day an older one left on it, which the job would make one of.
      isRecurring: false,
      attendanceKind: source.attendanceKind,
      // Its length (D14): a copy of a cleaning week lasts its week.
      wholeDays: source.wholeDays,
      durationDays: source.durationDays,
      congregationId,
    },
  })
  if (source.scheduleTemplates.length > 0) {
    await db.eventKindScheduleTemplate.createMany({
      data: source.scheduleTemplates.map(link => ({
        eventKindId: duplicated.id,
        scheduleTemplateId: link.scheduleTemplateId,
        order: link.order,
        inForm: link.inForm,
        congregationId,
      })),
    })
  }
  if (source.fields.length > 0) {
    await db.eventKindField.createMany({
      data: source.fields.map(field => ({ ...field, eventKindId: duplicated.id, congregationId })),
    })
  }
  audit({
    action: AuditAction.TemplateDuplicated,
    congregationId,
    actorId,
    entityType: 'EventTemplate',
    entityId: duplicated.id,
    metadata: { from: templateId },
  })
  return duplicated
}
