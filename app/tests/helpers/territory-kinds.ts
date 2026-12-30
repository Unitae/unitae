import type { Prisma, PrismaClient } from '~/database/generated/client'
import { seedBuiltInTerritoryKinds } from '~/features/territories/server/territory-kinds.server'

type Db = PrismaClient | Prisma.TransactionClient

/** The id of a type of the congregation, by its key: every congregation has the built-in ones, given here if needed. */
export async function kindIdOf(db: Db, congregationId: number, key = 'Classical'): Promise<number> {
  const find = () => db.territoryKind.findFirst({ where: { key, congregationId }, select: { id: true } })
  const kind = await find()
  if (kind != null) return kind.id
  await seedBuiltInTerritoryKinds(db as Prisma.TransactionClient, congregationId)
  const seeded = await find()
  if (seeded == null) throw new Error(`Congregation ${congregationId} has no territory type ${key}`)
  return seeded.id
}

/**
 * Two types a congregation created, whose keys mean nothing to the code: one made by entrance, and one made only of
 * zones, that the survey doesn't ask about.
 */
export const HOSTEL = {
  key: '6f1d2a34-hostel',
  name: 'Foyers',
  isBuiltIn: false,
  letter: 'F',
  isSurveyed: true,
  entranceName: 'Foyer',
  durationDays: 45,
} as const
export const MARKET = {
  key: '9b7c5e10-market',
  name: 'Marchés',
  isBuiltIn: false,
  letter: 'M',
  mode: 'Zone',
  isSurveyed: false,
  durationDays: 30,
} as const

type OwnKind = Partial<Omit<Prisma.TerritoryKindUncheckedCreateInput, 'congregationId'>> & { key: string }

/** Gives the congregation a type of its own, `HOSTEL` when none is given. */
export function createOwnKind(db: Db, congregationId: number, kind: OwnKind = HOSTEL) {
  return db.territoryKind.create({ data: { letter: 'X', isBuiltIn: false, isSurveyed: true, ...kind, congregationId } })
}
