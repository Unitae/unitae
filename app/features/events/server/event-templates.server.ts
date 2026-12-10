import { type AttendanceKind, countsInAverages } from '~/features/events/model/attendance-kind.type'
import { isSystemTemplate } from '~/features/events/model/event-template.type'
import { kindHasPrivate } from '~/features/events/server/event-audience.server'
import { lockTemplates, TEMPLATE_PROGRAMME_COUNT } from '~/features/events/server/give-programme.server'
import {
  TEMPLATE_ITEMS_INCLUDE,
  withPartsAndDuties,
  withProgrammeCounts,
} from '~/features/events/server/template-item-reads.server'
import * as m from '~/i18n/paraglide/messages'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

const RESPONSIBLE_ROLE = { select: { id: true, key: true, name: true } } as const

/**
 * The event types, each with what its schedule templates hold and its own responsible role, never its
 * schedule templates' ones.
 */
export async function getTemplates(db: TransactionClient, congregationId: number) {
  const rows = await db.eventTemplate.findMany({
    where: { congregationId },
    include: {
      _count: { select: { events: true } },
      // Its items: those of the schedule templates it uses, beside its events.
      ...TEMPLATE_PROGRAMME_COUNT,
      responsibleRole: RESPONSIBLE_ROLE,
    },
    orderBy: { name: 'asc' },
  })
  return rows.map(row => withProgrammeCounts(row))
}

/** A kind with its parts and duties, as the template-item reads give them. */
export async function getTemplateById(db: TransactionClient, templateId: number, congregationId: number) {
  const row = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    include: TEMPLATE_ITEMS_INCLUDE,
  })
  return row && withPartsAndDuties(row)
}

export async function updateTemplate(
  db: TransactionClient,
  templateId: number,
  data: {
    name?: string
    description?: string
    color?: string
    attendanceKind?: AttendanceKind
    /** A midweek kind proposes its workbook on creation (EventTemplate.proposesWorkbook). */
    proposesWorkbook?: boolean
  },
  congregationId: number,
  actorId: number,
) {
  // System templates (freeform) back domain concepts referenced by key: createFreeformEvent looks its own up. The
  // settings UI already presents them as read-only except for the colour swatch; this is the belt-and-suspenders check
  // on the writer.
  const existing = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    select: {
      key: true,
      name: true,
      description: true,
      color: true,
      attendanceKind: true,
      proposesWorkbook: true,
    },
  })
  const scoped = existing != null && isSystemTemplate(existing.key) ? { color: data.color } : data
  // Only what differs from the saved template is written and logged: a save that changes nothing leaves no trace.
  const changed = Object.fromEntries(
    Object.entries(scoped).filter(
      ([field, value]) =>
        value !== undefined && (existing == null || existing[field as keyof typeof existing] !== value),
    ),
  ) as typeof scoped
  if (Object.keys(changed).length === 0) return null
  await refuseCountingPrivate(db, templateId, changed.attendanceKind, congregationId)

  const updated = await db.eventTemplate.update({
    where: {
      id_congregationId: { id: templateId, congregationId },
    },
    data: {
      ...changed,
      ...(changed.name != null ? { name: sanitizeText(changed.name) } : {}),
      ...('description' in changed && changed.description != null
        ? { description: sanitizeText(changed.description) }
        : {}),
    },
  })
  // Its schedule templates keep their own names: Réglages › « Modèles de planning » names them.
  audit({
    action: AuditAction.TemplateUpdated,
    congregationId,
    actorId,
    entityType: 'EventTemplate',
    entityId: templateId,
    metadata: { fields: Object.keys(changed) },
  })
  return updated
}

/**
 * Refuses to count for the averages a kind something of which is private: its counts are the whole congregation's.
 * Its row is locked, so an audience set at the same moment is seen.
 */
async function refuseCountingPrivate(
  db: TransactionClient,
  templateId: number,
  attendanceKind: AttendanceKind | undefined,
  congregationId: number,
) {
  if (attendanceKind == null || !countsInAverages(attendanceKind)) return
  await lockTemplates(db, [templateId], congregationId)
  const { timezone } = await db.congregation.findFirstOrThrow({
    where: { id: congregationId },
    select: { timezone: true },
  })
  if (await kindHasPrivate(db, templateId, { congregationId, now: new Date(), timeZone: timezone })) {
    throw new ValidationError('attendanceKind', m.settings_template_counted_private())
  }
}
