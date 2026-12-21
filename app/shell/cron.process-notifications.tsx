import { flushSettledNotifications } from '~/features/notifications/server/flush-settled.server'
import { verifyCronSecret } from '~/shared/utils/cron.server'

import type { Route } from './+types/cron.process-notifications'

export async function loader({ request }: Route.LoaderArgs) {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  if (!verifyCronSecret(request)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const result = await flushSettledNotifications()

  // A refused digest is a fault to notice (the job fails): its events are pending again, so calling again is safe.
  const ok = result.digestsRefused === 0
  return Response.json({ ok, ...result }, { status: ok ? 200 : 500 })
}
