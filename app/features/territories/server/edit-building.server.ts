import type { Building } from '~/database/generated/client'

import { getPerimeterPaths } from '~/features/territories/server/perimeter.server'

import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { pointInPolygon } from '~/shared/utils/point-in-polygon.server'
import { stripDiacritics } from '~/shared/utils/strip-diacritics'
import { followZones } from './follow-zones.server'
import { recalculateEntranceCentroid } from './update-buildings-in-entrance.server'

export async function editBuilding(
  db: TransactionClient,
  buildingId: number,
  congregationId: number,
  {
    address,
    coordinates = {},
    actorId,
  }: {
    address: { number: string; street: string; zip: string }
    coordinates?: { latitude?: number; longitude?: number }
    actorId: number
  },
): Promise<Building> {
  let isInTerritory = true
  if (coordinates.latitude != null && coordinates.longitude != null) {
    const perimeter = await getPerimeterPaths(db)
    if (perimeter != null) {
      isInTerritory = pointInPolygon(
        [coordinates.latitude, coordinates.longitude],
        perimeter.map(p => [p.lat, p.lng]),
      )
    }
  }

  const concerned = { buildings: { some: { id: buildingId } } }
  const building = await followZones(db, { congregationId, actorId, concerned }, async () => {
    const building = await db.building.update({
      where: {
        id_congregationId: { id: buildingId, congregationId },
      },
      data: {
        number: address.number,
        street: address.street,
        streetNormalized: stripDiacritics(address.street),
        zip: address.zip,
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        inTerritory: isInTerritory,
      },
      include: { entrances: { select: { id: true } } },
    })

    for (const entrance of building.entrances) {
      await recalculateEntranceCentroid(db, entrance.id, congregationId)
    }
    return building
  })

  audit({ action: AuditAction.BuildingUpdated, congregationId, actorId, entityType: 'Building', entityId: buildingId })
  return building
}
