import { type AttendanceKind, countsInAverages } from '~/features/events/model/attendance-kind.type'
import { isSystemTemplate } from '~/features/events/model/event-template.type'
import { ResponsibilityScope } from '~/features/events/model/responsibility-scope.type'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { kindHasPrivate } from '~/features/events/server/event-audience.server'
import { lockTemplates, TEMPLATE_PROGRAMME_COUNT } from '~/features/events/server/give-programme.server'
import { syncTemplateScheduleTemplates } from '~/features/events/server/schedule-templates.server'
import * as m from '~/i18n/paraglide/messages'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

const RESPONSIBLE_ROLE = { select: { id: true, key: true, name: true } } as const

/**
 * The event types, each with what its schedule templates hold (6b-0) and its own responsible role (D54), never its
 * schedule templates' ones.
 */
export function getTemplates(db: TransactionClient, congregationId: number) {
  return db.eventTemplate.findMany({
    where: { congregationId },
    include: {
      // Its items: those of the schedule templates it uses (6b-0), beside its events.
      _count: { select: { events: true, ...TEMPLATE_PROGRAMME_COUNT._count.select } },
      scheduleTemplates: {
        orderBy: TEMPLATE_PROGRAMME_COUNT.scheduleTemplates.orderBy,
        select: TEMPLATE_PROGRAMME_COUNT.scheduleTemplates.select,
      },
      responsibleRole: RESPONSIBLE_ROLE,
    },
    orderBy: { name: 'asc' },
  })
}

export function getTemplateById(db: TransactionClient, templateId: number, congregationId: number) {
  return db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    include: {
      parts: { orderBy: { order: 'asc' } },
      serviceParts: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
    },
  })
}

export async function updateTemplate(
  db: TransactionClient,
  templateId: number,
  data: {
    name?: string
    description?: string
    color?: string
    attendanceKind?: AttendanceKind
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
  // Its schedule templates keep their own names: Réglages › « Modèles de planning » names them (user, 2026-11-24).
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
 * Refuses to count for the averages a kind something of which is private (D80): its counts are the whole congregation's.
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
