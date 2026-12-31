import type { TransactionClient } from '~/shared/infra/db.server'
import type { ExportStep } from './export-steps.type'

export function territorySteps(db: TransactionClient): ExportStep[] {
  return [
    {
      name: 'territories',
      export: async () => {
        const territories = await db.territory.findMany({
          select: { id: true, number: true, kind: { select: { key: true } }, notes: true, zone: true },
          // The import numbers them in this order, and the older of two territories has the side their zones share.
          orderBy: { id: 'asc' },
        })
        return territories.map(({ kind, ...territory }) => ({ ...territory, type: kind.key }))
      },
    },
    {
      name: 'territory-kinds',
      export: () =>
        db.territoryKind.findMany({
          select: {
            id: true,
            key: true,
            name: true,
            letter: true,
            isBuiltIn: true,
            mode: true,
            durationDays: true,
            isSurveyed: true,
            entranceName: true,
          },
          orderBy: { id: 'asc' },
        }),
    },
    {
      name: 'territory-kind-allowed-roles',
      export: () =>
        db.territoryKindAllowedRole.findMany({
          select: { kindId: true, roleId: true },
        }),
    },
    {
      name: 'territory-card-overlays',
      export: () =>
        db.territoryCardOverlay.findMany({
          select: { id: true, name: true, color: true, paths: true },
        }),
    },
    {
      name: 'territory-perimeter',
      export: () =>
        db.territoryPerimeter.findMany({
          select: { paths: true },
        }),
    },
    {
      name: 'buildings',
      export: () =>
        db.building.findMany({
          select: {
            id: true,
            number: true,
            street: true,
            zip: true,
            latitude: true,
            longitude: true,
            active: true,
            inTerritory: true,
            inOpenData: true,
            lastSeenInSourceAt: true,
            prospectionDate: true,
            notes: true,
            importantNotes: true,
          },
        }),
    },
    {
      name: 'building-entrances',
      export: async () => {
        const entrances = await db.buildingEntrance.findMany({
          select: {
            id: true,
            kind: true,
            territoryKind: { select: { key: true } },
            shopKind: true,
            homes: true,
            phones: true,
            liberals: true,
            access: true,
            isPMR: true,
            isOpenEarly: true,
            isMailboxOpen: true,
            notes: true,
          },
        })
        // One surveyed for a type of the congregation carries that type's key.
        return entrances.map(({ territoryKind, kind, ...entrance }) => ({
          ...entrance,
          kind: territoryKind?.key ?? kind,
        }))
      },
    },
    {
      name: 'building-accesses',
      export: () =>
        db.buildingAccess.findMany({
          select: { id: true, entranceId: true, type: true, position: true },
        }),
    },
    {
      name: 'building-residential-data',
      export: () =>
        db.buildingResidentialData.findMany({
          select: { id: true, buildingId: true, entranceId: true, homes: true, phones: true, liberals: true },
        }),
    },
    {
      name: 'territory-entrance-links',
      export: async () => {
        const territories = await db.territory.findMany({
          select: { id: true, entrances: { select: { id: true } } },
        })
        const links: { territoryId: number; entranceId: number }[] = []
        for (const t of territories) {
          for (const e of t.entrances) {
            links.push({ territoryId: t.id, entranceId: e.id })
          }
        }
        return links
      },
    },
    {
      name: 'building-entrance-links',
      export: async () => {
        const buildings = await db.building.findMany({
          select: { id: true, entrances: { select: { id: true } } },
        })
        const links: { buildingId: number; entranceId: number }[] = []
        for (const b of buildings) {
          for (const e of b.entrances) {
            links.push({ buildingId: b.id, entranceId: e.id })
          }
        }
        return links
      },
    },
    {
      name: 'campaigns',
      export: () =>
        db.campaign.findMany({
          select: {
            id: true,
            name: true,
            notes: true,
            startDate: true,
            endDate: true,
            restPeriodDays: true,
            startRegularAction: true,
            startAutoReassign: true,
            endCloseCampaign: true,
            endRegularAction: true,
            activatedAt: true,
            endedAt: true,
          },
        }),
    },
    {
      // None for a campaign that covers every territory.
      name: 'campaign-territories',
      export: () => db.campaignTerritory.findMany({ select: { campaignId: true, territoryId: true } }),
    },
    {
      name: 'attributions',
      export: () =>
        db.attribution.findMany({
          select: {
            id: true,
            type: true,
            publisherId: true,
            territoryId: true,
            startDate: true,
            endDate: true,
            lateDate: true,
            notes: true,
            campaignId: true,
            pausedAt: true,
            pausedByCampaignId: true,
          },
        }),
    },
  ]
}
