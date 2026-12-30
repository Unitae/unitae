import type { DetailedBuilding } from '~/features/territories/model/detailed-building.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { surveyedKindSelect } from './territory-kinds.queries'

export async function getBuildingDetails(
  db: TransactionClient,
  buildingId: number,
  congregationId: number,
): Promise<DetailedBuilding | null> {
  return await db.building.findUnique({
    where: { id_congregationId: { id: buildingId, congregationId } },
    include: {
      entrances: {
        include: {
          territoryKind: { select: surveyedKindSelect },
          buildings: true,
          territories: true,
          accesses: { orderBy: { position: 'asc' } },
          residentialData: true,
        },
      },
      residentialData: true,
    },
  })
}
