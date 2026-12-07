import { dataRightsOf, readFollowedDataState } from '~/features/settings/server/data-page-state.server'
import { currentAccountContext, permissionsContext } from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'
import type { Route } from './+types/progress'

// The page's poll: the state of the jobs it follows, nothing else. The page revalidates only when a state here
// differs from the one it shows, so the rest of its data is not read again every few seconds.
export async function loader({ request, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  // The same rights as the page: a caller holding neither is refused. A poll is not followed to the page, hence no redirect.
  if (!permissions.has(Permission.CanExportCongregationData) && !permissions.has(Permission.CanImportCongregationData))
    throw new Response(null, { status: 403 })
  const currentUser = context.get(currentAccountContext)
  const followed = await readFollowedDataState(
    new URL(request.url).searchParams,
    { congregationId: currentUser.congregationId, userId: currentUser.id },
    dataRightsOf(permissions),
  )
  return {
    exportJob: followed.exportJob,
    importJob: followed.importJob,
    check: followed.check ? { state: followed.check.state } : null,
  }
}
