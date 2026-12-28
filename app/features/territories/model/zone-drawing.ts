import type { Draft, DraftChange } from './territory-draft'
import { type MapPoint, territoryOutline } from './territory-outline'
import { METRES_PER_DEGREE, type ZonePoint, zonesOverlap } from './territory-zone'
import type { ZonePreview } from './zone-preview'
import type { NeighbourZone } from './zoning.type'

// What the editor needs to draw a zone, beside the rules of the zone itself (territory-zone).

/** What the form posts for a zone left as it was. A word, since an empty field is dropped when the form is read. */
export const ZONE_UNCHANGED = 'unchanged'

/** Room left around the entrances a first zone is proposed from: the width of a street. */
const PROPOSAL_MARGIN_METRES = 20

const metresPerLng = (lat: number) => METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180)

/** A first zone for a territory that has a list: around its entrances, a street's width away. Null without any. */
export function zoneAround(points: readonly MapPoint[]): ZonePoint[] | null {
  const corners = points.flatMap(({ lat, lng }) => {
    const north = PROPOSAL_MARGIN_METRES / METRES_PER_DEGREE
    const east = PROPOSAL_MARGIN_METRES / metresPerLng(lat)
    return [
      { lat: lat - north, lng: lng - east },
      { lat: lat - north, lng: lng + east },
      { lat: lat + north, lng: lng + east },
      { lat: lat + north, lng: lng - east },
    ]
  })
  const outline = territoryOutline(corners)
  return outline.length === 0 ? null : outline
}

/** The neighbours a zone takes ground from. */
export function zonesTouched(zone: ZonePoint[], neighbours: readonly NeighbourZone[]): NeighbourZone[] {
  return neighbours.filter(neighbour => zonesOverlap(zone, neighbour.zone))
}

/** The zone without one of its corners; the zone as it is when three are left. */
export function withoutCorner(zone: ZonePoint[], index: number): ZonePoint[] {
  return zone.length <= 3 ? zone : zone.filter((_, i) => i !== index)
}

/**
 * Where a point laid near a neighbour goes: on its corner when one is within reach, else on its side, else nowhere
 * (null). Two zones drawn along the same street then share that side instead of overlapping or leaving a gap.
 */
export function snapToNeighbours(
  point: ZonePoint,
  neighbours: readonly NeighbourZone[],
  reachMetres: number,
): ZonePoint | null {
  const scale = metresPerLng(point.lat)
  const distance = (other: ZonePoint) =>
    Math.hypot((other.lng - point.lng) * scale, (other.lat - point.lat) * METRES_PER_DEGREE)
  const nearest = (candidates: ZonePoint[]) => {
    const [best] = candidates
      .map(candidate => ({ candidate, away: distance(candidate) }))
      .sort((a, b) => a.away - b.away)
    return best != null && best.away <= reachMetres ? best.candidate : null
  }

  const corner = nearest(neighbours.flatMap(neighbour => neighbour.zone))
  if (corner != null) return corner
  return nearest(
    neighbours.flatMap(({ zone }) =>
      zone.map((from, i) => closestOnSide(point, from, zone[(i + 1) % zone.length], scale)),
    ),
  )
}

function closestOnSide(point: ZonePoint, from: ZonePoint, to: ZonePoint, scale: number): ZonePoint {
  const east = (to.lng - from.lng) * scale
  const north = (to.lat - from.lat) * METRES_PER_DEGREE
  const length = east * east + north * north
  if (length === 0) return from
  const along = ((point.lng - from.lng) * scale * east + (point.lat - from.lat) * METRES_PER_DEGREE * north) / length
  const part = Math.max(0, Math.min(1, along))
  return { lat: from.lat + part * (to.lat - from.lat), lng: from.lng + part * (to.lng - from.lng) }
}

/** What a zone would change, in the shape of the changes the editor already draws and counts. */
export function previewDraft(preview: ZonePreview): Draft {
  const inside = new Map(preview.entrances.map(entrance => [entrance.id, entrance]))
  const entering = preview.entering.flatMap(({ id, from }): DraftChange[] => {
    const entrance = inside.get(id)
    if (entrance == null) return []
    return [from[0] == null ? { kind: 'add', entrance } : { kind: 'take', entrance, from: from[0] }]
  })
  const leaving = preview.leaving.map(({ entrance }): DraftChange => ({ kind: 'remove', entrance }))
  return new Map([...entering, ...leaving].map(change => [change.entrance.id, change]))
}
