import { describe, expect, it } from 'vitest'
import { getMapArea } from './map-area.queries'

// The congregation's part of the map: its perimeter and its placed entrances together, so that every entrance can be
// reached on a map. A fake client stands in for Prisma; RLS scoping is the caller's `withScope`.

type Extremes = { latitude: number | null; longitude: number | null }

function fakeDb({
  perimeter,
  min,
  max,
  zones = [],
  overlays = [],
}: {
  perimeter: { lat: number; lng: number }[] | null
  min: Extremes
  max: Extremes
  zones?: { lat: number; lng: number }[][]
  overlays?: { lat: number; lng: number }[][]
}) {
  return {
    territoryPerimeter: { findFirst: async () => (perimeter == null ? null : { id: 1, paths: perimeter }) },
    buildingEntrance: { aggregate: async () => ({ _min: min, _max: max }) },
    territoryCardOverlay: {
      findMany: async () => overlays.map((paths, id) => ({ id, name: null, color: '#C2175B', paths })),
    },
    territoryKind: { findMany: async () => (zones.length > 0 ? [{ key: 'Classical' }] : []) },
    territory: { findMany: async () => zones.map((zone, id) => ({ id, zone })) },
  } as never
}

const CONGREGATION = 10
const NOTHING = { latitude: null, longitude: null }

describe('getMapArea', () => {
  it('follows the perimeter when the entrances lie within it, and hands it back for the cut', async () => {
    const perimeter = [
      { lat: 48.0, lng: 2.0 },
      { lat: 48.0, lng: 3.0 },
      { lat: 48.5, lng: 3.0 },
    ]
    const result = await getMapArea(
      fakeDb({ perimeter, min: { latitude: 48.1, longitude: 2.4 }, max: { latitude: 48.3, longitude: 2.9 } }),
      CONGREGATION,
    )
    expect(result?.perimeter).toEqual(perimeter)
    expect(result?.area.swLat).toBeCloseTo(47.9)
    expect(result?.area.neLng).toBeCloseTo(3.2)
  })

  it('reaches the entrances placed beyond the perimeter, and then cuts to the rectangle', async () => {
    const perimeter = [
      { lat: 48.0, lng: 2.0 },
      { lat: 48.0, lng: 3.0 },
      { lat: 48.5, lng: 3.0 },
    ]
    const result = await getMapArea(
      fakeDb({ perimeter, min: { latitude: 48.1, longitude: 2.4 }, max: { latitude: 49.0, longitude: 3.5 } }),
      CONGREGATION,
    )
    // 48.0 → 49.0 and 2.0 → 3.5, each widened by a fifth.
    expect(result?.area.neLat).toBeCloseTo(49.2)
    expect(result?.area.neLng).toBeCloseTo(3.8)
    expect(result?.area.swLat).toBeCloseTo(47.8)
    expect(result?.perimeter).toBeNull()
  })

  it('takes the placed entrances when there is no perimeter', async () => {
    const result = await getMapArea(
      fakeDb({ perimeter: null, min: { latitude: 48.0, longitude: 2.0 }, max: { latitude: 48.5, longitude: 3.0 } }),
      CONGREGATION,
    )
    expect(result?.perimeter).toBeNull()
    expect(result?.area.swLat).toBeCloseTo(47.9)
    expect(result?.area.neLat).toBeCloseTo(48.6)
    expect(result?.area.swLng).toBeCloseTo(1.8)
  })

  it('has no area while nothing is drawn or placed', async () => {
    expect(await getMapArea(fakeDb({ perimeter: null, min: NOTHING, max: NOTHING }), CONGREGATION)).toBeNull()
  })

  it('ignores a perimeter too small to be a shape', async () => {
    const result = await getMapArea(
      fakeDb({
        perimeter: [{ lat: 0, lng: 0 }],
        min: { latitude: 48.0, longitude: 2.0 },
        max: { latitude: 48.5, longitude: 3.0 },
      }),
      CONGREGATION,
    )
    expect(result?.perimeter).toBeNull()
    expect(result?.area.swLat).toBeCloseTo(47.9)
  })

  it('reaches a zone drawn beyond the perimeter, even with nothing surveyed in it', async () => {
    const perimeter = [
      { lat: 48.0, lng: 2.0 },
      { lat: 48.0, lng: 3.0 },
      { lat: 48.5, lng: 3.0 },
    ]
    const zone = [
      { lat: 48.4, lng: 2.9 },
      { lat: 48.4, lng: 3.5 },
      { lat: 49.0, lng: 3.5 },
    ]
    const result = await getMapArea(fakeDb({ perimeter, min: NOTHING, max: NOTHING, zones: [zone] }), CONGREGATION)
    // 48.0 → 49.0 and 2.0 → 3.5, each widened by a fifth.
    expect(result?.area.neLat).toBeCloseTo(49.2)
    expect(result?.area.neLng).toBeCloseTo(3.8)
    expect(result?.perimeter).toBeNull()
  })

  // Every printed card shows them: a file cut to the perimeter could miss a part of them.
  it('reaches the zones of the congregation map, and cuts to the rectangle as soon as there is one', async () => {
    const perimeter = [
      { lat: 48.0, lng: 2.0 },
      { lat: 48.0, lng: 3.0 },
      { lat: 48.5, lng: 3.0 },
    ]
    const area = (overlay: { lat: number; lng: number }[]) =>
      getMapArea(fakeDb({ perimeter, min: NOTHING, max: NOTHING, overlays: [overlay] }), CONGREGATION)

    const beyond = await area([...perimeter, { lat: 49.0, lng: 3.5 }])
    expect(beyond?.area.neLat).toBeCloseTo(49.2)
    expect(beyond?.area.neLng).toBeCloseTo(3.8)
    expect(beyond?.perimeter).toBeNull()
    expect((await area(perimeter))?.perimeter).toBeNull()
  })
})
