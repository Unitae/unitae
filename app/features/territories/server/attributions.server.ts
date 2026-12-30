import type { TransactionClient } from '~/shared/infra/db.server'
import { kindRefSelect } from './territory-kinds.queries'

export function findActiveAttributionsForPublisher(db: TransactionClient, publisherId: number, congregationId: number) {
  return db.attribution.findMany({
    where: { publisherId, endDate: null, congregationId },
    include: { territory: { omit: { zone: true }, include: { kind: { select: kindRefSelect } } } },
    orderBy: [{ startDate: 'asc' }],
  })
}

export function findTerritoryWithHistory(db: TransactionClient, territoryId: number, congregationId: number) {
  return db.territory.findUnique({
    where: {
      id_congregationId: { id: territoryId, congregationId },
    },
    include: {
      kind: { select: kindRefSelect },
      entrances: {
        where: { buildings: { some: { active: true } } },
        include: { buildings: { where: { active: true } } },
      },
      attributions: {
        include: { publisher: true },
        orderBy: [{ startDate: 'desc' }],
      },
    },
  })
}
