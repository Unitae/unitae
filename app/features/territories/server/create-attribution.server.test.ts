import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TerritoryAttributionKind } from '~/features/territories/model/territory-attribution-kind.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'

vi.mock('~/shared/domain/audit.server', () => ({ AuditAction: {}, audit: vi.fn() }))
vi.mock('./campaign.queries', () => ({ getActiveCampaign: vi.fn() }))
vi.mock('./attribution-eligibility.policy', async importOriginal => ({
  ...(await importOriginal<typeof import('./attribution-eligibility.policy')>()),
  assertPublisherAllowedForKind: vi.fn(),
}))

const mockDb = {
  // aggregate.assign runs _assertNoActiveOverlap (findMany) and the
  // occupied-territory guard for campaign assignments (findFirst).
  attribution: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  // findFirst resolves the kind for the role gate; findUniqueOrThrow is the aggregate's own read.
  territory: { findUniqueOrThrow: vi.fn(), findFirst: vi.fn() },
  territoryKind: { findFirst: vi.fn() },
}

const DAYS: Record<string, number> = { Classical: 120, Phone: 14, Commerces: 60, '6f1d2a34-hostel': 45 }

const { createAttribution } = await import('./create-attribution.server')
const { getActiveCampaign } = await import('./campaign.queries')
const { assertPublisherAllowedForKind } = await import('./attribution-eligibility.policy')
const { ConflictError } = await import('~/shared/errors/app-error.server')

const baseParams = {
  publisherId: 1,
  territoryId: 2,
  startDate: '2025-03-15',
  notes: 'test',
  congregationId: 10,
  actorId: 99,
}

// Local midnight of the input — must match parseLocalDate behavior.
const expectedStartDate = new Date(2025, 2, 15)

function buildExpectedLateDate(addDays: number): Date {
  const next = new Date(expectedStartDate)
  next.setDate(next.getDate() + addDays)
  return next
}

beforeEach(() => {
  vi.resetAllMocks()
  mockDb.territoryKind.findFirst.mockImplementation(async (args: { where: { key: string } }) => ({
    durationDays: DAYS[args.where.key],
  }))
  vi.mocked(getActiveCampaign).mockResolvedValue(null as never)
  mockDb.attribution.create.mockResolvedValue({} as never)
  mockDb.attribution.findMany.mockResolvedValue([])
  mockDb.attribution.findFirst.mockResolvedValue(null as never)
  mockDb.territory.findUniqueOrThrow.mockResolvedValue({ kind: { key: TerritoryKindKey.Classical } } as never)
  mockDb.territory.findFirst.mockResolvedValue({ kind: { key: TerritoryKindKey.Classical } } as never)
})

describe('createAttribution', () => {
  it('stores startDate at local midnight, not UTC midnight', async () => {
    await createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Default })

    const call = mockDb.attribution.create.mock.calls[0][0]
    expect(call.data.startDate).toEqual(expectedStartDate)
  })

  it('is due after the days its type of territory says', async () => {
    await createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Default })

    const call = mockDb.attribution.create.mock.calls[0][0]
    expect(call.data.lateDate).toEqual(buildExpectedLateDate(120))
  })

  it('is due after the days a type of the congregation says', async () => {
    const hostel = { kind: { key: '6f1d2a34-hostel' } }
    mockDb.territory.findUniqueOrThrow.mockResolvedValue(hostel as never)
    mockDb.territory.findFirst.mockResolvedValue(hostel as never)

    await createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Default })

    expect(mockDb.attribution.create.mock.calls[0][0].data.lateDate).toEqual(buildExpectedLateDate(45))
    expect(vi.mocked(assertPublisherAllowedForKind).mock.calls[0][1]).toBe('6f1d2a34-hostel')
  })

  it('creates nothing by phone on another type than door-to-door', async () => {
    mockDb.territory.findFirst.mockResolvedValue({ kind: { key: TerritoryKindKey.Commerces } } as never)

    await expect(
      createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Phone }),
    ).rejects.toThrow('phone_method_not_allowed')
    expect(mockDb.attribution.create).not.toHaveBeenCalled()
  })

  it('uses phone duration (14 days) for phone attribution type', async () => {
    await createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Phone })

    const call = mockDb.attribution.create.mock.calls[0][0]
    expect(call.data.lateDate).toEqual(buildExpectedLateDate(14))
  })

  it('makes a campaign attribution due when the campaign closes', async () => {
    vi.mocked(getActiveCampaign).mockResolvedValue({
      id: 5,
      endDate: new Date(2025, 4, 20),
      endCloseCampaign: true,
    } as never)

    await createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Default, campaignId: 5 })

    const call = mockDb.attribution.create.mock.calls[0][0]
    expect(call.data.lateDate).toEqual(new Date(2025, 4, 21))
  })

  it('uses commerce duration (60 days) for commerce territory type', async () => {
    mockDb.territory.findUniqueOrThrow.mockResolvedValue({ kind: { key: TerritoryKindKey.Commerces } } as never)

    await createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Default })

    const call = mockDb.attribution.create.mock.calls[0][0]
    expect(call.data.lateDate).toEqual(buildExpectedLateDate(60))
  })

  it('returns the created attribution', async () => {
    const fake = { id: 42, publisherId: 1, territoryId: 2 }
    mockDb.attribution.create.mockResolvedValue(fake as never)

    const result = await createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Default })

    expect(result).toEqual(fake)
  })

  it('creates nothing when the publisher fails the role gate', async () => {
    vi.mocked(assertPublisherAllowedForKind).mockRejectedValue(new ConflictError('publisher_role_not_allowed'))

    await expect(
      createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Default }),
    ).rejects.toThrow('publisher_role_not_allowed')
    expect(mockDb.attribution.create).not.toHaveBeenCalled()
  })

  it('creates the attribution when the gate passes', async () => {
    mockDb.territory.findFirst.mockResolvedValue({ kind: { key: TerritoryKindKey.Phone } } as never)

    await createAttribution(mockDb as never, { ...baseParams, type: TerritoryAttributionKind.Default })

    expect(mockDb.attribution.create).toHaveBeenCalled()
  })
})
