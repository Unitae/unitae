import type { EditorEntrance } from '~/features/territories/model/editor-entrance.type'
import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { closeZone, type ZonePoint } from '~/features/territories/model/territory-zone'
import type { ZonePreview, ZonePreviewTerritory } from '~/features/territories/model/zone-preview'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { MapVisibilityContext } from './map-visibility'
import { editorEntrance, entranceSelect } from './territory-editor.queries'
import { listEntrancesConcerned } from './territory-zone.server'
import { findEntranceMoves, listDrawnTerritories } from './zone-membership.server'

/** Stands for a territory not created yet. It will be the youngest, so an entrance on a shared side is not its own. */
const NOT_CREATED = Number.MAX_SAFE_INTEGER

/**
 * What saving this zone would do, by the rule of the save itself: the entrances the territory would hold, those that
 * come in and from where, those that leave and to whom. Writes nothing and waits for nobody, so a save made meanwhile
 * may still change the answer. The zone must have passed `zoneProblem`; an overlap is the editor's to say.
 */
export async function previewTerritoryZone(
  db: TransactionClient,
  target: { territoryId: number | null; type: TerritoryKindKey; zone: ZonePoint[]; congregationId: number },
  ctx: MapVisibilityContext,
): Promise<ZonePreview> {
  const { type, congregationId } = target
  const id = target.territoryId ?? NOT_CREATED
  const zone = closeZone(target.zone)

  const drawn = await listDrawnTerritories(db, congregationId, type)
  const zones = [...drawn.filter(other => other.id !== id), { id, zone }].sort((a, b) => a.id - b.id)
  const entranceIds = await listEntrancesConcerned(db, { ...target, zone })
  const moves = await findEntranceMoves(db, { congregationId, type, entranceIds }, zones, ctx)

  const entering = moves.filter(move => move.to === id)
  const leaving = moves.filter(move => move.from.includes(id))
  const left = new Set(leaving.map(move => move.entranceId))

  const rows = await db.buildingEntrance.findMany({
    where: {
      congregationId,
      OR: [
        { id: { in: [...entering, ...leaving].map(move => move.entranceId) } },
        ...(target.territoryId == null ? [] : [{ territories: { some: { id } } }]),
      ],
    },
    select: entranceSelect,
    orderBy: { id: 'asc' },
  })
  const entrances = new Map(rows.map(row => [row.id, editorEntrance(row)]))
  const territories = await namedTerritories(db, congregationId, moves)
  const named = (ids: number[]) => ids.flatMap(territoryId => territories.get(territoryId) ?? [])

  return {
    entrances: [...entrances.values()].filter((entrance): entrance is EditorEntrance => {
      return entrance != null && !left.has(entrance.id)
    }),
    entering: entering.map(move => ({ id: move.entranceId, from: named(move.from) })),
    leaving: leaving.flatMap(move => {
      const entrance = entrances.get(move.entranceId)
      return entrance == null ? [] : [{ entrance, to: named(move.to == null ? [] : [move.to])[0] ?? null }]
    }),
  }
}

async function namedTerritories(
  db: TransactionClient,
  congregationId: number,
  moves: { from: number[]; to: number | null }[],
): Promise<Map<number, ZonePreviewTerritory>> {
  const ids = new Set(moves.flatMap(move => (move.to == null ? move.from : [...move.from, move.to])))
  ids.delete(NOT_CREATED)
  const rows = await db.territory.findMany({
    where: { congregationId, id: { in: [...ids] } },
    select: { id: true, number: true, zone: true },
  })
  return new Map(rows.map(row => [row.id, { id: row.id, number: row.number, drawn: row.zone != null }]))
}
