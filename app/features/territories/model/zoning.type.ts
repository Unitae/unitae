import type { ZonePoint } from './territory-zone'

export interface NeighbourZone {
  id: number
  number: string
  zone: ZonePoint[]
}

/** A territory made by zone, for the editor: its zone, `null` until it is drawn, and those drawn for the others of its
 * type. */
export interface Zoning {
  zone: ZonePoint[] | null
  neighbours: NeighbourZone[]
  /** False for a type whose buildings are never surveyed: its zones hold no entrance, and none is spoken of. */
  surveyed: boolean
}
