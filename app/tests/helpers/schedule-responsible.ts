import { ResponsibilityScope } from '~/features/events/model/responsibility-scope.type'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Makes a role the responsible of a type's first schedule template of a scope's sort, its programme's or its duties'.
 * The template must exist already (its first item of that sort made it); null leaves it to the managers. What « Modèles de planning » sets, without
 * its audit entry. For tests and fixtures: a type no longer holds responsibles of its own apart from the kind's own responsible.
 */
export async function setScheduleResponsible(
  db: TransactionClient,
  templateId: number,
  roleId: number | null,
  congregationId: number,
  scope: ResponsibilityScope = ResponsibilityScope.Programme,
) {
  const kind = scope === ResponsibilityScope.Service ? ScheduleKind.Duty : ScheduleKind.Programme
  const link = await db.eventKindScheduleTemplate.findFirst({
    where: { eventKindId: templateId, congregationId, scheduleTemplate: { kind } },
    orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
    select: { scheduleTemplateId: true },
  })
  if (link == null)
    throw new Error(`kind ${templateId} has no ${kind} schedule template: give it an item of that kind first`)
  await db.scheduleTemplate.update({
    // biome-ignore lint/style/useNamingConvention: Prisma's compound key
    where: { id_congregationId: { id: link.scheduleTemplateId, congregationId } },
    data: { responsibleRoleId: roleId },
  })
}
