import { data } from 'react-router'
import { z } from 'zod'
import { findRoadPath } from '~/features/territories/server/road-path.server'
import { permissionsContext, requirePermission } from '~/shared/auth/route-context.server'
import logger from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'

import type { Route } from './+types/road-path'

const pointSchema = z.object({ lat: z.number().min(-85).max(85), lng: z.number().min(-180).max(180) })
const sideSchema = z.object({ from: pointSchema, to: pointSchema })

/** The way along the roads between two points of a zone, for the territory editor. Reads only. */
export async function action({ request, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  requirePermission(permissions, Permission.CanManageTerritories)

  const side = sideSchema.safeParse(await request.json().catch(() => null))
  if (!side.success) return data({ error: 'invalid_params' }, { status: 400 })
  try {
    const answer = await findRoadPath(side.data.from, side.data.to)
    return answer ?? data({ error: 'no_base_map' }, { status: 503 })
  } catch (error) {
    logger.warn('Map tiles: the roads around the edge of a zone could not be read', { tag: 'map-tiles', error })
    return data({ error: 'unreadable_base_map' }, { status: 503 })
  }
}
