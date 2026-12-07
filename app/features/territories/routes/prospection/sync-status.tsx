import { getBuildingSyncState } from '~/features/territories/server/building-sync.queries'
import {
  layoutGate,
  permissionsContext,
  requirePermission,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'

import type { Route } from './+types/sync-status'

// The status line of « Synchroniser » polls this while a sync runs: the state of the latest run and nothing else, so
// the page revalidates only when that state changes (a run ending, or another starting), not every few seconds.
// Same gate as the page it serves, in middleware, so it covers the resource route too.
export const middleware: Route.MiddlewareFunction[] = [
  layoutGate(permissions => permissions.has(Permission.CanViewProspection)),
]

export function loader({ context }: Route.LoaderArgs) {
  requirePermission(context.get(permissionsContext), Permission.CanViewProspection)
  return withScopeFromContext(context, async (db, congregationId) => ({
    run: await getBuildingSyncState(db, congregationId),
  }))
}
