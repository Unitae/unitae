import { type ZonePoint, zoneContains } from '~/features/territories/model/territory-zone'
import type { ZonePreview, ZonePreviewTerritory } from '~/features/territories/model/zone-preview'

/** What a zone would change, grouped the way the editor says it. */
export interface ZoneChanges {
  /** In no territory of the type until now. */
  entering: string[]
  taken: { from: ZonePreviewTerritory; addresses: string[] }[]
  /** Out of the zone or without a position, to no territory of the type. */
  leaving: string[]
  /** On the list and inside the zone, yet leaving: not surveyed, or without what the type needs to be worked. */
  unfit: string[]
  passing: { to: ZonePreviewTerritory; addresses: string[] }[]
}

/** `zone` is the one the preview is about. */
export function zoneChanges(preview: ZonePreview, zone: ZonePoint[]): ZoneChanges {
  const addressOf = new Map(
    [...preview.entrances, ...preview.leaving.map(({ entrance }) => entrance)].map(({ id, address }) => [
      id,
      `${address.number} ${address.street}`,
    ]),
  )
  const named = (id: number) => addressOf.get(id) ?? ''
  const taken = new Map<number, { from: ZonePreviewTerritory; addresses: string[] }>()
  const passing = new Map<number, { to: ZonePreviewTerritory; addresses: string[] }>()

  for (const { id, from } of preview.entering) {
    for (const territory of from) {
      const group = taken.get(territory.id) ?? { from: territory, addresses: [] }
      group.addresses.push(named(id))
      taken.set(territory.id, group)
    }
  }
  for (const { entrance, to } of preview.leaving) {
    if (to == null) continue
    const group = passing.get(to.id) ?? { to, addresses: [] }
    group.addresses.push(named(entrance.id))
    passing.set(to.id, group)
  }
  const nowhere = preview.leaving.filter(({ to }) => to == null).map(({ entrance }) => entrance)
  const isInside = ({ latitude, longitude }: (typeof nowhere)[number]) =>
    latitude != null && longitude != null && zoneContains(zone, { lat: latitude, lng: longitude })
  return {
    entering: preview.entering.filter(({ from }) => from.length === 0).map(({ id }) => named(id)),
    taken: [...taken.values()],
    leaving: nowhere.filter(entrance => !isInside(entrance)).map(({ id }) => named(id)),
    unfit: nowhere.filter(isInside).map(({ id }) => named(id)),
    passing: [...passing.values()],
  }
}
