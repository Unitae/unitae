import type { Bbox } from '~/features/territories/model/bbox.type'
import type { KindKey } from '~/features/territories/model/territory-kind.type'
import type { FreeEntranceFilters } from '~/features/territories/server/map-visibility'

export type EntrancesInBboxParams =
  | { mode: 'edit'; bbox: Bbox; territoryId: number }
  /** The split tool: free entrances only, within its filters. */
  | { mode: 'create'; bbox: Bbox; kind: KindKey; filters: FreeEntranceFilters }
  /** The territory editor creating a territory: what the edit map shows, without a territory of its own yet. */
  | { mode: 'new'; bbox: Bbox; kind: KindKey }

function parseBbox(value: string | null): Bbox | null {
  if (!value) return null
  const parts = value.split(',').map(Number)
  if (parts.length !== 4 || parts.some(n => Number.isNaN(n))) return null
  const [swLat, swLng, neLat, neLng] = parts
  return { swLat, swLng, neLat, neLng }
}

export function parseEntrancesInBboxParams(searchParams: URLSearchParams): EntrancesInBboxParams | null {
  const bbox = parseBbox(searchParams.get('bbox'))
  if (bbox == null) return null

  const mode = searchParams.get('mode') ?? 'edit'

  if (mode === 'edit') {
    const territoryId = Number(searchParams.get('territoryId'))
    if (!Number.isInteger(territoryId) || territoryId <= 0) return null
    return { mode: 'edit', bbox, territoryId }
  }

  if (mode === 'create' || mode === 'new') {
    // A type the congregation does not have finds nothing.
    const kind = searchParams.get('kind')
    if (!kind) return null
    return mode === 'create' ? { mode, bbox, kind, filters: parseFilters(searchParams) } : { mode, bbox, kind }
  }

  return null
}

/** `zip`, `access` (a way in's number) and `street`, as the split tool puts them in its address. */
export function parseFilters(searchParams: URLSearchParams): FreeEntranceFilters {
  const filters: FreeEntranceFilters = {}
  const zip = searchParams.get('zip')?.trim()
  if (zip) filters.zip = zip
  const access = Number(searchParams.get('access') ?? Number.NaN)
  if (Number.isInteger(access)) filters.access = access
  const street = searchParams.get('street')?.trim()
  if (street) filters.street = street
  return filters
}
