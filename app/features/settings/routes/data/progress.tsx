import type { FollowAnswer } from '~/features/settings/model/data-follow'
import { dataRightsOf, readFollowedDataState, toFollowView } from '~/features/settings/server/data-page-state.server'
import { currentAccountContext, permissionsContext } from '~/shared/auth/route-context.server'
import { createLogger } from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'
import type { Route } from './+types/progress'

const logger = createLogger('settings-data')

/** How long the poll waits on the queue before it answers that it could not read the jobs. */
export const FOLLOW_READ_TIMEOUT_MS = 5000

/** A read that is not answered in time rejects, so a dead Redis cannot hang the page's poll. */
function withTimeout<T>(read: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`queue read not answered within ${ms} ms`)), ms)
  })
  return Promise.race([read, timeout]).finally(() => clearTimeout(timer))
}

// The page's poll: the state of the jobs it follows, nothing else. The page revalidates only when a state here
// differs from the one it shows, so the rest of its data is not read again every few seconds. An operational failure
// is answered as `unavailable`, not thrown: the page's error boundary would replace the whole page for a poll.
export async function loader({ request, context }: Route.LoaderArgs): Promise<FollowAnswer> {
  const permissions = context.get(permissionsContext)
  const rights = dataRightsOf(permissions)
  // The same rights as the page: a caller holding neither is refused. A poll is not followed to the page, hence no redirect.
  if (!rights.canExport && !rights.canImport) throw new Response(null, { status: 403 })
  const currentUser = context.get(currentAccountContext)
  try {
    const followed = await withTimeout(
      readFollowedDataState(
        new URL(request.url).searchParams,
        { congregationId: currentUser.congregationId, userId: currentUser.id },
        rights,
      ),
      FOLLOW_READ_TIMEOUT_MS,
    )
    return toFollowView(followed)
  } catch (error) {
    logger.warn('Data progress poll could not read its jobs', { userId: currentUser.id, error })
    return { unavailable: true }
  }
}
