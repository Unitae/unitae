import { redirect } from 'react-router'
import { canViewEmergencyInfo } from '~/features/publishers/model/emergency-access'
import { getPublishersWithEmergencyInfo } from '~/features/publishers/server/emergency.queries'
import { EmergencyRosterDocument } from '~/features/publishers/ui/EmergencyRosterDocument'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { isDemoCongregation } from '~/shared/domain/demo-mode.server'
import { renderPdfResponse, sanitizeFilename } from '~/shared/infra/pdf.server'
import { Permission } from '~/shared/types/permission'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { requireParamId } from '~/shared/utils/params.server'

import type { Route } from './+types/emergency-roster-group'

export async function loader({ params, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const groupId = requireParamId(params.groupId, '/publishers')

  // The guards and reads run in the scope; the render happens after it closes, holding no pool connection.
  const scoped = await withScopeFromContext(context, async db => {
    const group = await db.publisherGroup.findFirst({
      where: { id: groupId, congregationId: currentUser.congregationId },
      select: { id: true, name: true },
    })
    if (!group) throw redirect('/publishers')

    const canView = canViewEmergencyInfo({
      hasViewer: permissions.has(Permission.CanViewEmergencyInfo),
      hasManager: permissions.has(Permission.CanManageEmergencyInfo),
      myResponsibleGroupId: currentUser.member?.responsibleFor?.id ?? null,
      myDeputyGroupId: currentUser.member?.deputyFor?.id ?? null,
      targetGroupId: group.id,
    })
    if (!canView) throw redirect('/')

    const publishers = await getPublishersWithEmergencyInfo(db, currentUser.congregationId, { groupId })
    return { group, publishers }
  })
  return renderPdfResponse(
    <EmergencyRosterDocument title={formatGroupName(scoped.group.name)} publishers={scoped.publishers} />,
    `urgences-${sanitizeFilename(scoped.group.name)}.pdf`,
    { demo: isDemoCongregation(context.get(congregationContext)) },
  )
}
