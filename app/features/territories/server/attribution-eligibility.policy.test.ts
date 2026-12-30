import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TerritoryAttributionKind } from '~/features/territories/model/territory-attribution-kind.type'

vi.mock('~/shared/auth/permissions.server', () => ({
  findMembersWithAnyRole: vi.fn(),
}))

vi.mock('./territory-kinds.queries', () => ({
  getKindAllowedRoleIds: vi.fn(),
}))

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    territory: { findFirst: vi.fn() },
    attribution: { findFirst: vi.fn() },
    member: { findFirst: vi.fn() },
  },
}))

const {
  assertMethodAllowedForAttribution,
  assertMethodFitsKind,
  assertPublisherAllowedForAttribution,
  assertPublisherAllowedForKind,
} = await import('./attribution-eligibility.policy')
const { unscopedDb: db } = await import('~/shared/infra/db.server')
const { findMembersWithAnyRole } = await import('~/shared/auth/permissions.server')
const { getKindAllowedRoleIds } = await import('./territory-kinds.queries')
const { ConflictError } = await import('~/shared/errors/app-error.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.member.findFirst).mockResolvedValue({ isPublisher: true } as never)
})

describe('assertPublisherAllowedForKind', () => {
  it('passes when the kind carries no restriction', async () => {
    vi.mocked(getKindAllowedRoleIds).mockResolvedValue([])

    await expect(assertPublisherAllowedForKind(db, 'Classical', 5, 4)).resolves.toBeUndefined()
    expect(findMembersWithAnyRole).not.toHaveBeenCalled()
  })

  it('rejects someone who is not a publisher, even for a kind without restriction', async () => {
    vi.mocked(db.member.findFirst).mockResolvedValue({ isPublisher: false } as never)
    vi.mocked(getKindAllowedRoleIds).mockResolvedValue([])

    await expect(assertPublisherAllowedForKind(db, 'Classical', 5, 4)).rejects.toThrow('not_a_publisher')

    vi.mocked(db.member.findFirst).mockResolvedValue(null as never)
    await expect(assertPublisherAllowedForKind(db, 'Classical', 5, 4)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('passes when the publisher holds one of the allowed roles', async () => {
    vi.mocked(getKindAllowedRoleIds).mockResolvedValue([7])
    vi.mocked(findMembersWithAnyRole).mockResolvedValue([5, 9])

    await expect(assertPublisherAllowedForKind(db, 'Phone', 5, 4)).resolves.toBeUndefined()
  })

  it('rejects a publisher who holds none of the allowed roles', async () => {
    vi.mocked(getKindAllowedRoleIds).mockResolvedValue([7])
    vi.mocked(findMembersWithAnyRole).mockResolvedValue([9])

    await expect(assertPublisherAllowedForKind(db, 'Phone', 5, 4)).rejects.toThrow(ConflictError)
    await expect(assertPublisherAllowedForKind(db, 'Phone', 5, 4)).rejects.toThrow('publisher_role_not_allowed')
  })
})

describe('assertPublisherAllowedForAttribution', () => {
  it('resolves the kind from the attribution territory before checking', async () => {
    vi.mocked(db.attribution.findFirst).mockResolvedValue({
      publisherId: 2,
      territory: { kind: { key: 'Phone' } },
    } as never)
    vi.mocked(getKindAllowedRoleIds).mockResolvedValue([7])
    vi.mocked(findMembersWithAnyRole).mockResolvedValue([5])

    await expect(assertPublisherAllowedForAttribution(db, 11, 5, 4)).resolves.toBeUndefined()
    expect(getKindAllowedRoleIds).toHaveBeenCalledWith(db, 'Phone', 4)
  })

  it('rejects a change to a publisher who does not qualify for the territory kind', async () => {
    vi.mocked(db.attribution.findFirst).mockResolvedValue({
      publisherId: 2,
      territory: { kind: { key: 'Phone' } },
    } as never)
    vi.mocked(getKindAllowedRoleIds).mockResolvedValue([7])
    vi.mocked(findMembersWithAnyRole).mockResolvedValue([9])

    await expect(assertPublisherAllowedForAttribution(db, 11, 5, 4)).rejects.toThrow('publisher_role_not_allowed')
  })

  it('leaves an unchanged publisher alone, so tightening a kind cannot lock an attribution', async () => {
    vi.mocked(db.attribution.findFirst).mockResolvedValue({
      publisherId: 5,
      territory: { kind: { key: 'Phone' } },
    } as never)
    vi.mocked(getKindAllowedRoleIds).mockResolvedValue([7])
    vi.mocked(findMembersWithAnyRole).mockResolvedValue([9])

    await expect(assertPublisherAllowedForAttribution(db, 11, 5, 4)).resolves.toBeUndefined()
    expect(getKindAllowedRoleIds).not.toHaveBeenCalled()
  })

  it('passes when the attribution is gone — the aggregate reports the real failure', async () => {
    vi.mocked(db.attribution.findFirst).mockResolvedValue(null as never)

    await expect(assertPublisherAllowedForAttribution(db, 11, 5, 4)).resolves.toBeUndefined()
    expect(getKindAllowedRoleIds).not.toHaveBeenCalled()
  })
})

describe('assertMethodFitsKind', () => {
  it('lets door-to-door territories go out by phone', () => {
    expect(() => assertMethodFitsKind(TerritoryAttributionKind.Phone, 'Classical')).not.toThrow()
  })

  it.each(['Phone', 'Commerces', '6f1d2a34-hostel'])('refuses phone work on %s, and takes the usual method', kind => {
    expect(() => assertMethodFitsKind(TerritoryAttributionKind.Phone, kind)).toThrow('phone_method_not_allowed')
    expect(() => assertMethodFitsKind(TerritoryAttributionKind.Default, kind)).not.toThrow()
  })
})

describe('assertMethodAllowedForAttribution', () => {
  const attributionOf = (type: string, kind: string) =>
    vi.mocked(db.attribution.findFirst).mockResolvedValue({ type, territory: { kind: { key: kind } } } as never)

  it('refuses a change to phone work on another type than door-to-door', async () => {
    attributionOf('Default', '6f1d2a34-hostel')

    await expect(assertMethodAllowedForAttribution(db, 11, TerritoryAttributionKind.Phone, 4)).rejects.toThrow(
      'phone_method_not_allowed',
    )
    expect(vi.mocked(db.attribution.findFirst).mock.calls[0][0]?.where).toEqual({ id: 11, congregationId: 4 })
  })

  it('takes it on a door-to-door territory', async () => {
    attributionOf('Default', 'Classical')

    await expect(assertMethodAllowedForAttribution(db, 11, TerritoryAttributionKind.Phone, 4)).resolves.toBeUndefined()
  })

  it('leaves alone one already by phone, and lets it go back to the usual method', async () => {
    attributionOf('Phone', 'Commerces')

    await expect(assertMethodAllowedForAttribution(db, 11, TerritoryAttributionKind.Phone, 4)).resolves.toBeUndefined()
    await expect(
      assertMethodAllowedForAttribution(db, 11, TerritoryAttributionKind.Default, 4),
    ).resolves.toBeUndefined()
  })

  it('passes when the attribution is gone, as the publisher check does', async () => {
    vi.mocked(db.attribution.findFirst).mockResolvedValue(null as never)

    await expect(assertMethodAllowedForAttribution(db, 11, TerritoryAttributionKind.Phone, 4)).resolves.toBeUndefined()
  })
})
