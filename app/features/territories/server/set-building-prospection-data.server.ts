import type { Building } from '~/database/generated/client'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import type { BuildingProspectionInput } from '~/features/territories/schemas/building-prospection.schema'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { ConflictError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { followZones } from './follow-zones.server'
import { recalculateEntranceAggregates, recalculateEntranceCentroid } from './update-buildings-in-entrance.server'

/** The survey ticks a type that was removed, or stopped being surveyed, while the page was open. */
export const SURVEYED_KIND_GONE = 'surveyed_kind_gone'

export async function setBuildingProspectionData(
  db: TransactionClient,
  buildingId: number,
  congregationId: number,
  input: BuildingProspectionInput,
  actorId: number,
): Promise<Building> {
  // Its entrances, and any other that still holds its figures.
  const concerned = { OR: [{ buildings: { some: { id: buildingId } } }, { residentialData: { some: { buildingId } } }] }
  const building = await followZones(db, { congregationId, actorId, concerned }, () =>
    saveProspection(db, buildingId, congregationId, input),
  )

  audit({
    action: AuditAction.BuildingProspectionUpdated,
    congregationId,
    actorId,
    entityType: 'Building',
    entityId: buildingId,
  })

  return building
}

async function saveProspection(
  db: TransactionClient,
  buildingId: number,
  congregationId: number,
  input: BuildingProspectionInput,
): Promise<Building> {
  const prospectionDate = input['prospection-date']

  const building = await db.building.update({
    where: { id_congregationId: { id: buildingId, congregationId } },
    data: { prospectionDate: prospectionDate ? new Date(prospectionDate) : null },
    include: {
      entrances: {
        where: { kind: EntranceKind.Residential },
        orderBy: { id: 'asc' },
        take: 1,
        include: { buildings: { select: { id: true } } },
      },
    },
  })

  const hasResidential = Boolean(input['has-residential'])
  const residentialEntrance = building.entrances[0]

  if (!hasResidential && residentialEntrance != null) {
    await removeResidentialEntrance(db, buildingId, congregationId, residentialEntrance)
  }

  // Create residential entrance if checked but doesn't exist
  if (hasResidential && residentialEntrance == null) {
    const newEntrance = await db.buildingEntrance.create({
      data: {
        kind: EntranceKind.Residential,
        buildings: { connect: { id: buildingId } },
        congregation: { connect: { id: congregationId } },
      },
    })
    building.entrances[0] = newEntrance as typeof residentialEntrance
  }

  const currentResidentialEntrance = hasResidential ? (building.entrances[0] ?? null) : null
  if (currentResidentialEntrance != null) {
    await saveResidentialEntrance(db, buildingId, congregationId, currentResidentialEntrance.id, input)
  }

  // Manage commerce entrances (supports multiple). A shop without a category is left out, with its notes.
  const notes = input['commerce-notes']
  const shops = input.shopkinds.map((kind, index) => ({ kind, notes: notes[index] ?? '' })).filter(({ kind }) => kind)
  await syncCommerceEntrances(
    db,
    buildingId,
    congregationId,
    shops.map(({ kind }) => kind),
    shops.map(shop => shop.notes),
  )

  await syncOwnEntrances(db, buildingId, congregationId, {
    ticked: input['own-kinds'],
    shown: input['own-kinds-shown'],
  })

  // Entrances just created, or saved before without a position: the maps and the zones would miss them.
  const unplaced = await db.buildingEntrance.findMany({
    where: { congregationId, latitude: null, buildings: { some: { id: buildingId } } },
    select: { id: true },
  })
  for (const entrance of unplaced) await recalculateEntranceCentroid(db, entrance.id, congregationId)

  return building
}

/** The residential entrance's access and notes, and this building's own figures, then the entrance totals. */
async function saveResidentialEntrance(
  db: TransactionClient,
  buildingId: number,
  congregationId: number,
  entranceId: number,
  input: BuildingProspectionInput,
) {
  const homes = input.homes ? Number(input.homes) : null
  const phones = input.phones ? Number(input.phones) : null
  const liberals = input.liberals ? Number(input.liberals) : null
  const accessType = input.access ? Number(input.access) : null

  await db.buildingEntrance.update({
    where: { id_congregationId: { id: entranceId, congregationId } },
    data: {
      access: accessType,
      isPMR: Boolean(input.pmr),
      isOpenEarly: Boolean(input.doors),
      isMailboxOpen: Boolean(input.mailboxes),
      notes: input['residential-notes'],
    },
  })

  // Figures left on another entrance (an older link that never moved them) come back to this one, and that
  // entrance's totals drop them.
  const recorded = await db.buildingResidentialData.findUnique({ where: { buildingId }, select: { entranceId: true } })
  await db.buildingResidentialData.upsert({
    where: { buildingId },
    update: { homes, phones, liberals, entranceId },
    create: {
      building: { connect: { id: buildingId } },
      entrance: { connect: { id: entranceId } },
      homes,
      phones,
      liberals,
      congregation: { connect: { id: congregationId } },
    },
  })

  await db.buildingAccess.deleteMany({ where: { entranceId, congregationId } })
  if (accessType != null) {
    await db.buildingAccess.create({
      data: {
        entrance: { connect: { id: entranceId } },
        type: accessType,
        position: 0,
        congregation: { connect: { id: congregationId } },
      },
    })
  }

  await recalculateEntranceAggregates(db, entranceId, congregationId)
  if (recorded != null && recorded.entranceId !== entranceId) {
    await recalculateEntranceAggregates(db, recorded.entranceId, congregationId)
  }
}

/** Removes the building's residential entrance. A shared one stays with the other buildings: only this one leaves. */
async function removeResidentialEntrance(
  db: TransactionClient,
  buildingId: number,
  congregationId: number,
  entrance: { id: number; buildings: { id: number }[] },
) {
  const where = { id_congregationId: { id: entrance.id, congregationId } }
  if (entrance.buildings.some(({ id }) => id !== buildingId)) {
    await db.buildingResidentialData.deleteMany({ where: { buildingId, congregationId } })
    await db.buildingEntrance.update({ where, data: { buildings: { disconnect: { id: buildingId } } } })
    await recalculateEntranceAggregates(db, entrance.id, congregationId)
    await recalculateEntranceCentroid(db, entrance.id, congregationId)
    return
  }
  await db.buildingResidentialData.deleteMany({ where: { entranceId: entrance.id, congregationId } })
  await db.buildingAccess.deleteMany({ where: { entranceId: entrance.id, congregationId } })
  await db.buildingEntrance.delete({ where })
}

async function syncCommerceEntrances(
  db: TransactionClient,
  buildingId: number,
  congregationId: number,
  shopKinds: string[],
  notes: string[],
) {
  const existing = await db.buildingEntrance.findMany({
    where: { kind: EntranceKind.Commerce, congregationId, buildings: { some: { id: buildingId } } },
    orderBy: { id: 'asc' },
  })

  // Update existing entrances or delete extras
  for (let i = 0; i < existing.length; i++) {
    if (i < shopKinds.length) {
      await db.buildingEntrance.update({
        where: { id_congregationId: { id: existing[i].id, congregationId } },
        data: { shopKind: shopKinds[i], notes: notes[i] ?? '' },
      })
    } else {
      await db.buildingEntrance.delete({ where: { id_congregationId: { id: existing[i].id, congregationId } } })
    }
  }

  // Create new entrances for remaining shopKinds
  for (let i = existing.length; i < shopKinds.length; i++) {
    await db.buildingEntrance.create({
      data: {
        kind: EntranceKind.Commerce,
        shopKind: shopKinds[i],
        notes: notes[i] ?? '',
        buildings: { connect: { id: buildingId } },
        congregation: { connect: { id: congregationId } },
      },
    })
  }
}

/**
 * Gives the building the entrances of the congregation's types that were ticked, and takes back those unticked. A type
 * ticked but no longer surveyed is refused: saving the rest would look as if it had been kept.
 */
async function syncOwnEntrances(
  db: TransactionClient,
  buildingId: number,
  congregationId: number,
  { ticked, shown }: { ticked: string[]; shown: string[] },
) {
  const kinds = await db.territoryKind.findMany({
    where: { congregationId, isSurveyed: true, key: { in: [...ticked, ...shown] } },
    select: {
      id: true,
      key: true,
      entrances: { where: { buildings: { some: { id: buildingId } } }, select: { id: true } },
    },
    orderBy: { id: 'asc' },
  })
  const known = new Set(kinds.map(({ key }) => key))
  if (ticked.some(key => !known.has(key))) throw new ConflictError(SURVEYED_KIND_GONE)
  for (const kind of kinds) {
    if (!ticked.includes(kind.key)) {
      for (const { id } of kind.entrances) {
        await db.buildingEntrance.delete({ where: { id_congregationId: { id, congregationId } } })
      }
    } else if (kind.entrances.length === 0) {
      await db.buildingEntrance.create({
        data: {
          territoryKind: { connect: { id_congregationId: { id: kind.id, congregationId } } },
          buildings: { connect: { id: buildingId } },
          congregation: { connect: { id: congregationId } },
        },
      })
    }
  }
}
