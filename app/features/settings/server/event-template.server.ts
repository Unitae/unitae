import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

export async function createEventTemplate(
  db: TransactionClient,
  data: {
    name: string
    key: string
    congregationId: number
    actorId: number
  },
) {
  const template = await db.eventTemplate.create({
    data: {
      name: data.name,
      key: data.key,
      // Its repetitions say when it takes place (D77).
      isRecurring: false,
      congregationId: data.congregationId,
    },
  })
  audit({
    action: AuditAction.TemplateCreated,
    congregationId: data.congregationId,
    actorId: data.actorId,
    entityType: 'EventTemplate',
    entityId: template.id,
    metadata: { name: template.name },
  })
  return template
}
