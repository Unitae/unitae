import { data } from 'react-router'
import { z } from 'zod'
import { getPhoneTerritoryActive } from '~/features/settings/index.server'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { zoneProblem } from '~/features/territories/model/territory-zone'
import { previewTerritoryZone } from '~/features/territories/server/territory-zone-preview.queries'
import { permissionsContext, requirePermission, withScopeFromContext } from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'

import type { Route } from './+types/zone-preview'

const previewSchema = z.object({
  /** The territory being edited, whose type counts; `null` while creating one of this kind. */
  territoryId: z.number().int().positive().nullable(),
  kind: z.enum(TerritoryKindKey),
  zone: z.array(z.object({ lat: z.number(), lng: z.number() })),
})

/**
 * What saving a drawn zone would do, for the territory editor. Reads only: it is a POST because a zone can be too long
 * for an address.
 */
export async function action({ request, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  requirePermission(permissions, Permission.CanManageTerritories)

  const body = previewSchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return data({ error: 'invalid_params' }, { status: 400 })
  const { territoryId, kind, zone } = body.data
  if (zoneProblem(zone) != null) return data({ error: 'invalid_zone' }, { status: 400 })

  return withScopeFromContext(context, async (db, congregationId) => {
    const territory =
      territoryId == null
        ? { type: kind }
        : await db.territory.findFirst({
            where: { id: territoryId, congregationId },
            select: { type: true },
          })
    if (territory == null) return data({ error: 'territory_not_found' }, { status: 404 })
    const phoneTypeActive = await getPhoneTerritoryActive(db, congregationId)
    return previewTerritoryZone(db, { territoryId, type: territory.type, zone, congregationId }, { phoneTypeActive })
  })
}
