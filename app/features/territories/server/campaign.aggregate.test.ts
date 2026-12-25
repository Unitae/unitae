import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConflictError } from '~/shared/errors/app-error.server'
import { parseLocalDate } from '~/shared/utils/date.server'

vi.mock('~/shared/domain/audit.server', () => ({ AuditAction: {}, audit: vi.fn() }))

const mockDb = {
  campaign: {
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
  attribution: { count: vi.fn() },
  campaignTerritory: {
    createMany: vi.fn(),
    deleteMany: vi.fn(),
  },
}

const { campaignWindowsOverlap, createCampaign, updateCampaign, deleteCampaign } = await import('./campaign.aggregate')
const { audit } = await import('~/shared/domain/audit.server')

const d = (iso: string) => new Date(iso)

describe('campaignWindowsOverlap', () => {
  it('detects intersecting windows', () => {
    expect(
      campaignWindowsOverlap(
        { startDate: d('2026-01-01'), endDate: d('2026-03-01') },
        { startDate: d('2026-02-01'), endDate: d('2026-04-01') },
      ),
    ).toBe(true)
  })

  it('treats windows sharing exactly one day as overlapping (endDate is inclusive)', () => {
    expect(
      campaignWindowsOverlap(
        { startDate: d('2026-01-01'), endDate: d('2026-03-01') },
        { startDate: d('2026-03-01'), endDate: d('2026-04-01') },
      ),
    ).toBe(true)
  })

  it('allows back-to-back windows one day apart', () => {
    expect(
      campaignWindowsOverlap(
        { startDate: d('2026-01-01'), endDate: d('2026-02-28') },
        { startDate: d('2026-03-01'), endDate: d('2026-04-01') },
      ),
    ).toBe(false)
  })

  it('detects full containment', () => {
    expect(
      campaignWindowsOverlap(
        { startDate: d('2026-01-01'), endDate: d('2026-12-31') },
        { startDate: d('2026-05-01'), endDate: d('2026-06-01') },
      ),
    ).toBe(true)
  })

  it('is symmetric', () => {
    const a = { startDate: d('2026-01-01'), endDate: d('2026-03-01') }
    const b = { startDate: d('2026-02-01'), endDate: d('2026-04-01') }
    expect(campaignWindowsOverlap(a, b)).toBe(campaignWindowsOverlap(b, a))
  })
})

const baseParams = {
  name: 'Invitation Mémorial 2026',
  notes: '',
  startDate: '2026-01-15',
  endDate: '2026-03-01',
  restPeriodDays: null,
  startRegularAction: 'Pause' as const,
  startAutoReassign: false,
  endCloseCampaign: true,
  endRegularAction: 'Resume' as const,
  scopeTerritoryIds: [] as number[],
  congregationId: 10,
  actorId: 99,
}

beforeEach(() => {
  vi.resetAllMocks()
  mockDb.campaign.findMany.mockResolvedValue([])
  mockDb.campaign.create.mockResolvedValue({ id: 1 } as never)
  mockDb.campaign.update.mockResolvedValue({ id: 1 } as never)
  mockDb.campaign.delete.mockResolvedValue({ id: 1 } as never)
  mockDb.campaignTerritory.createMany.mockResolvedValue({ count: 0 } as never)
  mockDb.campaignTerritory.deleteMany.mockResolvedValue({ count: 0 } as never)
  mockDb.attribution.count.mockResolvedValue(0)
})

describe('createCampaign', () => {
  it('stores day-granular local dates', async () => {
    await createCampaign(mockDb as never, baseParams)

    const call = mockDb.campaign.create.mock.calls[0][0]
    expect(call.data.startDate).toEqual(new Date(2026, 0, 15))
    expect(call.data.endDate).toEqual(new Date(2026, 2, 1))
  })

  it('rejects a window overlapping an existing campaign with campaign_overlap', async () => {
    mockDb.campaign.findMany.mockResolvedValue([
      { id: 7, startDate: new Date(2026, 1, 1), endDate: new Date(2026, 3, 1) },
    ] as never)

    await expect(createCampaign(mockDb as never, baseParams)).rejects.toThrow(ConflictError)
    await expect(createCampaign(mockDb as never, baseParams)).rejects.toThrow('campaign_overlap')
    expect(mockDb.campaign.create).not.toHaveBeenCalled()
  })

  it('accepts a window that does not overlap any existing campaign', async () => {
    mockDb.campaign.findMany.mockResolvedValue([
      { id: 7, startDate: new Date(2026, 3, 2), endDate: new Date(2026, 4, 1) },
    ] as never)

    await createCampaign(mockDb as never, baseParams)
    expect(mockDb.campaign.create).toHaveBeenCalled()
  })

  it('creates scope rows carrying congregationId', async () => {
    await createCampaign(mockDb as never, { ...baseParams, scopeTerritoryIds: [3, 4] })

    const call = mockDb.campaignTerritory.createMany.mock.calls[0][0]
    expect(call.data).toEqual([
      { campaignId: 1, territoryId: 3, congregationId: 10 },
      { campaignId: 1, territoryId: 4, congregationId: 10 },
    ])
  })

  it('creates no scope rows for an unscoped campaign', async () => {
    await createCampaign(mockDb as never, baseParams)
    expect(mockDb.campaignTerritory.createMany).not.toHaveBeenCalled()
  })

  it('audits the creation', async () => {
    await createCampaign(mockDb as never, baseParams)
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entityType: 'Campaign', entityId: 1 }))
  })
})

describe('updateCampaign', () => {
  beforeEach(() => {
    mockDb.campaign.findFirst.mockResolvedValue({
      id: 1,
      activatedAt: null,
      endedAt: null,
      startDate: new Date(2025, 0, 1),
      endDate: new Date(2025, 0, 31),
    } as never)
  })

  it('excludes the campaign itself from the overlap check', async () => {
    mockDb.campaign.findMany.mockResolvedValue([] as never)

    await updateCampaign(mockDb as never, 1, 10, 99, baseParams)

    const where = mockDb.campaign.findMany.mock.calls[0][0].where
    expect(where.id).toEqual({ not: 1 })
  })

  it('rejects when the new window overlaps another campaign', async () => {
    mockDb.campaign.findMany.mockResolvedValue([
      { id: 7, startDate: new Date(2026, 1, 1), endDate: new Date(2026, 3, 1) },
    ] as never)

    await expect(updateCampaign(mockDb as never, 1, 10, 99, baseParams)).rejects.toThrow('campaign_overlap')
  })

  it('keeps its name and options editable when its dates do not move, whatever an archive brought onto them', async () => {
    mockDb.campaign.findFirst.mockResolvedValue({
      id: 1,
      activatedAt: null,
      endedAt: null,
      startDate: parseLocalDate(baseParams.startDate),
      endDate: parseLocalDate(baseParams.endDate),
    } as never)
    mockDb.campaign.findMany.mockResolvedValue([
      { id: 7, startDate: new Date(2026, 1, 1), endDate: new Date(2026, 3, 1) },
    ] as never)

    await updateCampaign(mockDb as never, 1, 10, 99, { ...baseParams, name: 'Renamed' })

    expect(mockDb.campaign.update.mock.lastCall?.[0].data.name).toBe('Renamed')
  })

  it('moves its dates beside an ended campaign already on them, but onto no other', async () => {
    mockDb.campaign.findFirst.mockResolvedValue({
      id: 1,
      activatedAt: new Date(2026, 2, 1),
      endedAt: null,
      startDate: new Date(2026, 2, 1),
      endDate: new Date(2026, 2, 31),
    } as never)
    mockDb.campaign.findMany.mockResolvedValue([
      { id: 7, startDate: new Date(2026, 2, 10), endDate: new Date(2026, 2, 20) },
      { id: 8, startDate: new Date(2026, 3, 10), endDate: new Date(2026, 3, 20) },
    ] as never)
    const endOn = (endDate: string) => updateCampaign(mockDb as never, 1, 10, 99, { ...baseParams, endDate })

    await endOn('2026-04-05')
    expect(mockDb.campaign.update.mock.lastCall?.[0].data.endDate).toEqual(new Date(2026, 3, 5))
    await expect(endOn('2026-04-10')).rejects.toThrow('campaign_overlap')
  })

  it('never touches the scope — scope edits go through the lifecycle workflow', async () => {
    await updateCampaign(mockDb as never, 1, 10, 99, baseParams)

    expect(mockDb.campaignTerritory.deleteMany).not.toHaveBeenCalled()
    expect(mockDb.campaignTerritory.createMany).not.toHaveBeenCalled()
  })

  it('throws NotFound for an unknown campaign', async () => {
    mockDb.campaign.findFirst.mockResolvedValue(null as never)
    await expect(updateCampaign(mockDb as never, 1, 10, 99, baseParams)).rejects.toThrow('Campaign')
  })

  it('keeps the start settings of a campaign that has already started', async () => {
    mockDb.campaign.findFirst.mockResolvedValue({
      id: 1,
      activatedAt: new Date(2026, 0, 15),
      endedAt: null,
      startDate: new Date(2026, 0, 15),
      endDate: new Date(2026, 0, 31),
      startRegularAction: 'Close',
      startAutoReassign: false,
    } as never)

    await updateCampaign(mockDb as never, 1, 10, 99, {
      ...baseParams,
      startDate: '2026-02-01',
      startRegularAction: 'Pause',
      startAutoReassign: true,
    })

    const data = mockDb.campaign.update.mock.calls[0][0].data
    expect(data.startDate).toEqual(new Date(2026, 0, 15))
    expect(data.startRegularAction).toBe('Close')
    expect(data.startAutoReassign).toBe(false)
    // the rest still updates
    expect(data.name).toBe(baseParams.name)
  })
})

describe('updateCampaign — an ended campaign', () => {
  // Its end has run: changing its dates, options or rest would change nothing but what the page says happened.
  it('keeps everything but its name and notes', async () => {
    const ended = {
      id: 1,
      activatedAt: new Date(2026, 6, 1),
      endedAt: new Date(2026, 7, 1),
      startDate: new Date(2026, 6, 1),
      endDate: new Date(2026, 6, 31),
      restPeriodDays: 20,
      startRegularAction: 'Pause',
      startAutoReassign: true,
      endCloseCampaign: true,
      endRegularAction: 'Resume',
    }
    mockDb.campaign.findFirst.mockResolvedValue(ended as never)

    await updateCampaign(mockDb as never, 1, 10, 99, {
      ...baseParams,
      name: 'Assemblée régionale 2026',
      notes: 'Bilan : 88 %',
      endDate: '2026-12-31',
      restPeriodDays: 5,
      endCloseCampaign: false,
      endRegularAction: 'Close',
    })

    const data = mockDb.campaign.update.mock.calls[0][0].data
    expect(data).toEqual({ name: 'Assemblée régionale 2026', notes: 'Bilan : 88 %' })
    expect(mockDb.campaign.findMany).not.toHaveBeenCalled()
  })
})

describe('deleteCampaign', () => {
  it('forbids deleting an active campaign', async () => {
    mockDb.campaign.findFirst.mockResolvedValue({
      id: 1,
      activatedAt: new Date(2026, 0, 15),
      endedAt: null,
    } as never)

    await expect(deleteCampaign(mockDb as never, 1, 10, 99)).rejects.toThrow('campaign_active')
    expect(mockDb.campaign.delete).not.toHaveBeenCalled()
  })

  it('deletes a scheduled campaign', async () => {
    mockDb.campaign.findFirst.mockResolvedValue({ id: 1, activatedAt: null, endedAt: null } as never)

    await deleteCampaign(mockDb as never, 1, 10, 99)
    expect(mockDb.campaign.delete).toHaveBeenCalled()
  })

  it('refuses to delete a campaign still referenced by attributions', async () => {
    mockDb.campaign.findFirst.mockResolvedValue({
      id: 1,
      activatedAt: new Date(2026, 0, 15),
      endedAt: new Date(2026, 2, 1),
    } as never)
    mockDb.attribution.count.mockResolvedValue(3)

    await expect(deleteCampaign(mockDb as never, 1, 10, 99)).rejects.toThrow('campaign_has_attributions')
    expect(mockDb.campaign.delete).not.toHaveBeenCalled()
  })

  it('deletes an ended campaign', async () => {
    mockDb.campaign.findFirst.mockResolvedValue({
      id: 1,
      activatedAt: new Date(2026, 0, 15),
      endedAt: new Date(2026, 2, 1),
    } as never)

    await deleteCampaign(mockDb as never, 1, 10, 99)
    expect(mockDb.campaign.delete).toHaveBeenCalled()
  })
})
