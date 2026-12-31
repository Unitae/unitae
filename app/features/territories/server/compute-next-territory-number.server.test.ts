import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { territory: { count: vi.fn(), findMany: vi.fn() }, territoryKind: { findFirst: vi.fn() } },
}))

const { computeNextTerritoryNumber } = await import('./compute-next-territory-number.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

const LETTERS: Record<string, string> = {
  Classical: 'D',
  Phone: 'P',
  Commerces: 'C',
  '6f1d2a34-hostel': 'F',
  market: 'MA',
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.territory.findMany).mockResolvedValue([] as never)
  vi.mocked(db.territoryKind.findFirst).mockImplementation((async (args: { where: { key: string } }) => {
    const letter = LETTERS[args.where.key]
    return letter == null ? null : { id: 9, letter }
  }) as never)
})

describe('computeNextTerritoryNumber', () => {
  it('returns D-prefixed number for classical territories', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(4 as never)

    const result = await computeNextTerritoryNumber(db as never, 1, TerritoryKindKey.Classical)

    expect(result).toBe('D005')
  })

  it('starts the number with the letter of a type of the congregation', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(0 as never)

    const result = await computeNextTerritoryNumber(db as never, 1, '6f1d2a34-hostel')

    expect(result).toBe('F001')
  })

  it('starts it with both when the type has two', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(9 as never)

    const result = await computeNextTerritoryNumber(db as never, 1, 'market')

    expect(result).toBe('MA010')
  })

  it('returns C-prefixed number for commerces territories', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(2 as never)

    const result = await computeNextTerritoryNumber(db as never, 1, TerritoryKindKey.Commerces)

    expect(result).toBe('C003')
  })

  it('returns P-prefixed number for phones territories', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(11 as never)

    const result = await computeNextTerritoryNumber(db as never, 1, TerritoryKindKey.Phone)

    expect(result).toBe('P012')
  })

  it('pads to 3 digits when zero territories exist yet', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(0 as never)

    const result = await computeNextTerritoryNumber(db as never, 1, TerritoryKindKey.Classical)

    expect(result).toBe('D001')
  })

  it('does not truncate when the running count exceeds 3 digits', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(999 as never)

    const result = await computeNextTerritoryNumber(db as never, 1, TerritoryKindKey.Classical)

    expect(result).toBe('D1000')
  })

  it('scopes the count query by congregation and territory kind', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(0 as never)

    await computeNextTerritoryNumber(db as never, 42, TerritoryKindKey.Commerces)

    expect(vi.mocked(db.territoryKind.findFirst).mock.calls[0][0]?.where).toEqual({
      key: TerritoryKindKey.Commerces,
      congregationId: 42,
    })
    expect(db.territory.count).toHaveBeenCalledWith({ where: { kindId: 9, congregationId: 42 } })
  })

  it('moves on past the numbers already taken, however they are written', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(1 as never)
    vi.mocked(db.territory.findMany).mockResolvedValue([{ number: 'D002' }, { number: 'd003' }] as never)

    expect(await computeNextTerritoryNumber(db as never, 1, TerritoryKindKey.Classical)).toBe('D004')
  })

  it('refuses a type the congregation does not have', async () => {
    await expect(computeNextTerritoryNumber(db as never, 1, 'castle')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
