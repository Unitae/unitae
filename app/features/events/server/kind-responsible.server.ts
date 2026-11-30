import { isSystemTemplate } from '~/features/events/model/event-template.type'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import { listDelegatableRoles } from '~/shared/domain/roles.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** Why naming a kind's responsible is refused: a role the congregation may not delegate, or a built-in kind. */
export type KindResponsibleRefusal = 'role' | 'system'

/**
 * Names an event kind's own responsible role, or none (spec D54): who decides the kind and creates, changes and
 * deletes its events, never its schedules. Only a role the congregation may hand a schedule template to; a built-in
 * kind (« Autre évènement ») has none. Logged when it changes; null for a kind of another congregation.
 */
export async function setEventKindResponsible(
  db: TransactionClient,
  kindId: number,
  roleId: number | null,
  congregationId: number,
  actorId: number,
): Promise<{ ok: true } | { ok: false; reason: KindResponsibleRefusal } | null> {
  const kind = await db.eventTemplate.findFirst({
    where: { id: kindId, congregationId },
    select: { key: true, responsibleRoleId: true },
  })
  if (kind == null) return null
  if (roleId === kind.responsibleRoleId) return { ok: true }
  if (isSystemTemplate(kind.key)) return { ok: false, reason: 'system' }
  if (roleId != null && !(await listDelegatableRoles(db, congregationId)).some(role => role.id === roleId)) {
    return { ok: false, reason: 'role' }
  }
  await db.eventTemplate.update({
    where: { id_congregationId: { id: kindId, congregationId } },
    data: { responsibleRoleId: roleId },
  })
  await auditInTransaction(db, {
    action: AuditAction.TemplateUpdated,
    congregationId,
    actorId,
    entityType: 'EventTemplate',
    entityId: kindId,
    metadata: { responsibleRoleId: { from: kind.responsibleRoleId, to: roleId } },
  })
  return { ok: true }
}
