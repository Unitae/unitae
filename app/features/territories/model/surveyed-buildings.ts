interface EntranceBuildings {
  /** Its active buildings. */
  buildings: { id: number; prospectionDate: Date | null }[]
}

/** How many surveyed buildings these entrances lead to: one with several entrances counts once. */
export function countSurveyedBuildings(entrances: readonly EntranceBuildings[]): number {
  const surveyed = entrances.flatMap(entrance => entrance.buildings.filter(b => b.prospectionDate != null))
  return new Set(surveyed.map(building => building.id)).size
}
