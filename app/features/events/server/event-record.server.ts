import type { EventFormatValue } from '~/features/events/model/event-format.type'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import { EventTemplateKey } from '~/features/events/model/event-template.type'
import { AuditAction, audit, auditInTransaction } from '~/shared/domain/audit.server'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

export async function createFreeformEvent(
  db: TransactionClient,
  data: {
    name: string
    startDate: Date
    endDate: Date
    createdById: number
    congregationId: number
    /** Whole days, from 00:00 on the first to 23:59 on the last (« Autre évènement » over days). */
    allDay?: boolean
    restricted?: boolean
    /** « Format », null for not set. */
    format?: EventFormatValue | null
  },
) {
  // Freeform events are identified by
  // `template.key = 'freeform'`. A null templateId here silently drops the
  // event from cadence, board links, and the events list.
  const freeformTemplate = await db.eventTemplate.findFirst({
    where: { key: EventTemplateKey.Freeform, congregationId: data.congregationId },
  })
  if (!freeformTemplate) throw new NotFoundError('Freeform template')

  const event = await db.event.create({
    data: { ...data, templateId: freeformTemplate.id },
  })
  // Awaited, in the same transaction: the record of who created it stands or falls with the event.
  await auditInTransaction(db, {
    action: AuditAction.EventCreated,
    congregationId: data.congregationId,
    actorId: data.createdById,
    entityType: 'Event',
    entityId: event.id,
  })
  return event
}

// Explicit allowlist. Wider mutations (status, templateId, createdById) belong to
// dedicated mutators (release/unrelease/changeEventKind) so their invariants and audit
// trails live with the operation. Metadata logs field names only — no values.
export interface UpdateEventFields {
  name?: string
  startDate?: Date
  endDate?: Date
  /** « Format »: null for not set. Left out when the form does not send it. */
  format?: EventFormatValue | null
}

export async function updateEvent(
  db: TransactionClient,
  id: number,
  congregationId: number,
  data: UpdateEventFields,
  actorId: number,
) {
  // A meeting created ahead that someone moves is theirs from then on: the template's offer to move its upcoming
  // meetings, and the clean-ups of the job's untouched events, leave it where it was put.
  if (data.startDate !== undefined || data.endDate !== undefined) {
    await db.event.updateMany({
      where: { id, congregationId, origin: EventOrigin.Job },
      data: { origin: EventOrigin.Manual, createdById: actorId },
    })
  }
  // One a repetition holds that is renamed or moved is changed on its own: a later change to the repetition
  // leaves it alone. Writing what it already holds changes nothing.
  const before = await db.event.findFirst({
    where: { id, congregationId },
    select: { name: true, format: true, startDate: true, endDate: true, recurrenceRuleId: true },
  })
  const changes =
    before != null &&
    ((data.name !== undefined && data.name !== before.name) ||
      (data.format !== undefined && data.format !== before.format) ||
      (data.startDate !== undefined && data.startDate.getTime() !== before.startDate.getTime()) ||
      (data.endDate !== undefined && data.endDate.getTime() !== before.endDate.getTime()))
  const ownChange = changes && before?.recurrenceRuleId != null ? { changedOnce: true } : {}
  const event = await db.event.update({
    where: { id_congregationId: { id, congregationId } },
    data: { ...data, ...ownChange },
  })
  audit({
    action: AuditAction.EventUpdated,
    congregationId,
    actorId,
    entityType: 'Event',
    entityId: id,
    metadata: { fields: Object.keys(data) },
  })
  return event
}
