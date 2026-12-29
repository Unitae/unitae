import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BuildingProspectionInput } from '~/features/territories/schemas/building-prospection.schema'

const SENTINEL_ENTRANCE = { id: 42, kind: 'residential', buildings: [{ id: 1 }] }

vi.mock('./follow-zones.server', () => ({
  followZones: (_db: unknown, _target: unknown, change: () => unknown) => change(),
}))

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    building: { update: vi.fn() },
    buildingEntrance: { update: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), delete: vi.fn() },
    buildingResidentialData: { upsert: vi.fn(), aggregate: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn() },
    territoryKind: { findMany: vi.fn() },
    buildingAccess: { deleteMany: vi.fn(), create: vi.fn() },
  },
}))

vi.mock('~/shared/domain/audit.server', () => ({
  AuditAction: { BuildingProspectionUpdated: 'building.prospection.updated' },
  audit: vi.fn(),
}))

const { setBuildingProspectionData } = await import('./set-building-prospection-data.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

const defaultInput: BuildingProspectionInput = {
  'prospection-date': '',
  'has-residential': '',
  homes: '',
  phones: '',
  liberals: '',
  access: '',
  'residential-notes': '',
  'shared-entrance-buildings': '',
  shopkinds: [],
  'commerce-notes': [],
  'own-kinds': [],
  'own-kinds-shown': [],
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.building.update).mockResolvedValue({ id: 1, entrances: [SENTINEL_ENTRANCE] } as never)
  vi.mocked(db.buildingResidentialData.aggregate).mockResolvedValue({
    _sum: { homes: null, phones: null, liberals: null },
  } as never)
  vi.mocked(db.buildingEntrance.findMany).mockResolvedValue([] as never)
  vi.mocked(db.territoryKind.findMany).mockResolvedValue([] as never)
})

describe('setBuildingProspectionData', () => {
  it('parse la date de prospection', async () => {
    const input: BuildingProspectionInput = {
      ...defaultInput,
      'has-residential': 'on',
      'prospection-date': '2025-04-08',
    }

    await setBuildingProspectionData(db, 1, 7, input, 3)

    const callArgs = vi.mocked(db.building.update).mock.calls[0][0]
    expect(callArgs.data.prospectionDate).toBeInstanceOf(Date)
    expect(callArgs.where).toEqual({ id_congregationId: { id: 1, congregationId: 7 } })
  })

  it('la date de prospection est null par défaut', async () => {
    const input: BuildingProspectionInput = {
      ...defaultInput,
      'has-residential': 'on',
    }

    await setBuildingProspectionData(db, 1, 7, input, 3)

    const callArgs = vi.mocked(db.building.update).mock.calls[0][0]
    expect(callArgs.data.prospectionDate).toBeNull()
  })

  it("met à jour l'entrée résidentielle avec les données d'accès", async () => {
    const input: BuildingProspectionInput = {
      ...defaultInput,
      'has-residential': 'on',
      access: '3',
      pmr: 'on',
      doors: 'on',
      mailboxes: 'on',
    }

    await setBuildingProspectionData(db, 1, 7, input, 3)

    const callArgs = vi.mocked(db.buildingEntrance.update).mock.calls[0][0]
    expect(callArgs.data.access).toBe(3)
    expect(callArgs.data.isPMR).toBe(true)
    expect(callArgs.data.isOpenEarly).toBe(true)
    expect(callArgs.data.isMailboxOpen).toBe(true)
  })

  it('upsert les données résidentielles (homes, phones, liberals)', async () => {
    const input: BuildingProspectionInput = {
      ...defaultInput,
      'has-residential': 'on',
      homes: '15',
      phones: '3',
      liberals: '2',
    }

    await setBuildingProspectionData(db, 1, 7, input, 3)

    const callArgs = vi.mocked(db.buildingResidentialData.upsert).mock.calls[0][0]
    expect(callArgs.update.homes).toBe(15)
    expect(callArgs.update.phones).toBe(3)
    expect(callArgs.update.liberals).toBe(2)
  })

  it('les données résidentielles sont null par défaut', async () => {
    const input: BuildingProspectionInput = {
      ...defaultInput,
      'has-residential': 'on',
    }

    await setBuildingProspectionData(db, 1, 7, input, 3)

    const callArgs = vi.mocked(db.buildingResidentialData.upsert).mock.calls[0][0]
    expect(callArgs.update.homes).toBeNull()
    expect(callArgs.update.phones).toBeNull()
    expect(callArgs.update.liberals).toBeNull()
  })

  it('crée une entrée commerce pour chaque shopkinds soumis', async () => {
    const input: BuildingProspectionInput = {
      ...defaultInput,
      shopkinds: ['alimentaire', 'coiffure-cosmetiques'],
    }

    await setBuildingProspectionData(db, 1, 7, input, 3)

    expect(vi.mocked(db.buildingEntrance.create)).toHaveBeenCalledTimes(2)
  })

  it('only touches the entrances of the types the page showed', async () => {
    const kind = (id: number, key: string, entrances: { id: number }[]) => ({ id, key, entrances })
    vi.mocked(db.territoryKind.findMany).mockResolvedValue([
      kind(1, 'ticked-new', []),
      kind(2, 'ticked-there', [{ id: 20 }]),
      kind(3, 'unticked', [{ id: 30 }]),
    ] as never)

    await setBuildingProspectionData(
      db,
      1,
      7,
      {
        ...defaultInput,
        'has-residential': 'on',
        'own-kinds': ['ticked-new', 'ticked-there'],
        'own-kinds-shown': ['ticked-new', 'ticked-there', 'unticked'],
      },
      3,
    )

    expect(vi.mocked(db.territoryKind.findMany).mock.calls[0][0]?.where).toMatchObject({
      congregationId: 7,
      isSurveyed: true,
      key: { in: ['ticked-new', 'ticked-there', 'ticked-new', 'ticked-there', 'unticked'] },
    })
    expect(vi.mocked(db.buildingEntrance.create).mock.calls.map(([args]) => args.data.territoryKind)).toEqual([
      { connect: { id_congregationId: { id: 1, congregationId: 7 } } },
    ])
    expect(vi.mocked(db.buildingEntrance.delete).mock.calls.map(([args]) => args.where)).toEqual([
      { id_congregationId: { id: 30, congregationId: 7 } },
    ])
  })
})
