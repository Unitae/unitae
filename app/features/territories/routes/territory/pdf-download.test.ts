import { beforeEach, describe, expect, it, vi } from 'vitest'

// Regression: the territory's own holder may download its PDF without the right to see every
// territory. The guard compared Attribution.publisherId (a Member FK) with the login account's id,
// so a holder whose two ids differ was refused from the button on their own « Mes territoires » page.

const ACCOUNT_ID = 775
const MEMBER_ID = 1164
const OTHER_MEMBER_ID = 2210
const TERRITORY_ID = 33

const { congregationContext, currentAccountContext, permissionsContext, holder, zones } = vi.hoisted(() => ({
  congregationContext: Symbol('congregationContext'),
  currentAccountContext: Symbol('currentAccountContext'),
  permissionsContext: Symbol('permissionsContext'),
  holder: { memberId: 0 },
  zones: {
    made: { by: 'entrance' } as unknown,
    map: null as unknown,
    overlays: [] as unknown[],
    perimeter: [] as unknown[],
    entrances: [] as unknown[],
    list: false,
    inScope: false,
    drawnInScope: false,
  },
}))

vi.mock('~/shared/auth/route-context.server', () => ({
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext: async (_context: unknown, fn: (db: unknown) => unknown) => {
    zones.inScope = true
    try {
      return await fn({})
    } finally {
      zones.inScope = false
    }
  },
}))

vi.mock('~/features/territories/server/attributions.server', () => ({
  findTerritoryWithHistory: () =>
    Promise.resolve({
      id: TERRITORY_ID,
      number: 'T01',
      type: 'doors-to-doors',
      entrances: zones.entrances,
      attributions: [
        {
          endDate: null,
          publisherId: holder.memberId,
          publisher: { firstname: 'Élodie', lastname: 'Martin' },
          lateDate: new Date(2026, 11, 1),
          type: 'default',
          campaignId: null,
        },
      ],
    }),
}))

vi.mock('~/features/territories/server/card-overlays.server', () => ({
  listCardOverlays: () => Promise.resolve(zones.overlays),
}))
vi.mock('~/features/territories/server/perimeter.server', () => ({
  getPerimeterPaths: () => Promise.resolve(zones.perimeter),
}))
vi.mock('~/features/territories/server/position-map.server', () => ({
  drawPositionMap: vi.fn(() => {
    zones.drawnInScope ||= zones.inScope
    return Promise.resolve({ width: 270 })
  }),
}))
vi.mock('~/features/territories/ui/TerritoryDocument', () => ({
  TerritoryDocument: () => null,
  POSITION_MAP_SIZE: { width: 270, height: 380 },
  ZONE_MAP_SIZE: { width: 250, height: 325 },
}))
vi.mock('~/features/territories/server/zones-in-use.queries', () => ({
  readZoneState: () => Promise.resolve(zones.made),
}))
vi.mock('~/features/territories/server/print-map.server', () => ({
  drawZoneMap: vi.fn(() => {
    zones.drawnInScope ||= zones.inScope
    return Promise.resolve(zones.map)
  }),
}))
vi.mock('~/shared/domain/settings.server', () => ({
  getBoolSetting: (_db: unknown, key: string) => Promise.resolve(key === 'zone-card-list-active' && zones.list),
}))
vi.mock('~/shared/infra/pdf.server', () => ({
  renderPdfResponse: vi.fn(() => new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } })),
  sanitizeFilename: (value: string) => value,
}))

// The holder holds no right over territories: only the attribution can let them in.
const context = {
  get: (key: unknown) => {
    if (key === currentAccountContext) return { id: ACCOUNT_ID, congregationId: 42, member: { id: MEMBER_ID } }
    if (key === permissionsContext) return new Set()
    if (key === congregationContext) return { demoExpiresAt: null }
    return undefined
  },
}

const { loader } = await import('./pdf-download')
const { overwriteGetLocale } = await import('~/i18n/paraglide/runtime')
const { drawZoneMap } = await import('~/features/territories/server/print-map.server')
const { drawPositionMap } = await import('~/features/territories/server/position-map.server')
const { renderPdfResponse } = await import('~/shared/infra/pdf.server')

const ZONE = [
  { lat: 45.75, lng: 4.84 },
  { lat: 45.75, lng: 4.86 },
  { lat: 45.77, lng: 4.86 },
]

const CENTER = { lat: expect.closeTo(45.76, 5), lng: expect.closeTo(4.85, 5) }

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(zones, {
    made: { by: 'entrance' },
    map: null,
    overlays: [],
    perimeter: [],
    entrances: [],
    list: false,
    drawnInScope: false,
  })
})

const download = () =>
  loader({
    context,
    params: { territoryId: String(TERRITORY_ID) },
    request: new Request(`http://test/territories/territory/${TERRITORY_ID}/pdf`),
  } as never)

describe('territory PDF download', () => {
  it('lets the member holding the territory download it', async () => {
    holder.memberId = MEMBER_ID

    const response = await download()

    expect(response.headers.get('Content-Type')).toBe('application/pdf')
  })

  it('refuses someone who neither holds it nor may see every territory', async () => {
    holder.memberId = OTHER_MEMBER_ID

    await expect(download()).rejects.toThrow()
  })

  const printedZone = async () => {
    holder.memberId = MEMBER_ID
    await download()
    const [document] = vi.mocked(renderPdfResponse).mock.calls[0]
    return (document.props as { zone: unknown }).zone
  }

  it('prints the map of a drawn zone, with its list when the congregation wants it', async () => {
    zones.made = { by: 'zone', zone: ZONE }
    zones.map = { width: 250 }
    zones.list = true
    overwriteGetLocale(() => 'pt-PT')

    expect(await printedZone()).toEqual({ map: { width: 250 }, withList: true })
    expect(drawZoneMap).toHaveBeenCalledWith(ZONE, { width: 250, height: 325 }, 'pt-PT')
    // Tiles may come from afar: no database connection waits for them.
    expect(zones.drawnInScope).toBe(false)
  })

  it('prints no list unless the congregation asks for it, and passes on that the map could not be drawn', async () => {
    zones.made = { by: 'zone', zone: ZONE }

    expect(await printedZone()).toEqual({ map: null, withList: false })
  })

  it('keeps the usual card while the zone is still to draw, and for a type made by entrance', async () => {
    zones.list = true
    zones.made = { by: 'zone', zone: null }
    expect(await printedZone()).toBeNull()

    vi.mocked(renderPdfResponse).mockClear()
    zones.made = { by: 'entrance' }
    expect(await printedZone()).toBeNull()
    expect(drawZoneMap).not.toHaveBeenCalled()
  })
  const printedPosition = async () => {
    holder.memberId = MEMBER_ID
    await download()
    const [document] = vi.mocked(renderPdfResponse).mock.calls[0]
    return (document.props as { position: unknown }).position
  }

  it("ends with the congregation's territory, the marker in the middle of the zone", async () => {
    zones.made = { by: 'zone', zone: ZONE }
    zones.overlays = [{ id: 1, name: null, color: '#C2175B', paths: ZONE }]
    overwriteGetLocale(() => 'pt-PT')

    expect(await printedPosition()).toEqual({ width: 270 })
    expect(drawPositionMap).toHaveBeenCalledWith(
      { marker: CENTER, areas: [{ color: '#C2175B', points: ZONE }] },
      { width: 270, height: 380 },
      'pt-PT',
    )
    expect(zones.drawnInScope).toBe(false)
  })

  it('puts the marker at an address, over the boundary, for a territory made by entrance', async () => {
    zones.entrances = [{ id: 1, kind: 'Residential', buildings: [{ id: 1, latitude: 45.76, longitude: 4.85 }] }]
    zones.perimeter = ZONE
    await printedPosition()

    expect(drawPositionMap).toHaveBeenCalledWith(
      { marker: { lat: 45.76, lng: 4.85 }, areas: [{ color: null, points: ZONE }] },
      expect.anything(),
      expect.anything(),
    )
  })

  it('has no such page when neither the territory nor the congregation is anywhere', async () => {
    expect(await printedPosition()).toBeNull()
    expect(drawPositionMap).not.toHaveBeenCalled()
  })
})
