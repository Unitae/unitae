/** What there is to visit on a territory. */
export interface TerritoryQuantity {
  homes: number
  phones: number
  entrances: number
  /** The surveyed buildings in its zone; null for a territory made of a list. */
  buildings: number | null
}
