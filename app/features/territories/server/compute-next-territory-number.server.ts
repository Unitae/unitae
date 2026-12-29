import type { KindKey } from '~/features/territories/model/territory-kind.type'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * The number suggested for the next territory of a type: its letter, then the count of its territories plus one, moved
 * on past the numbers already taken, whatever type took them.
 */
export async function computeNextTerritoryNumber(
  db: TransactionClient,
  congregationId: number,
  key: KindKey,
): Promise<string> {
  const kind = await db.territoryKind.findFirst({ where: { key, congregationId }, select: { id: true, letter: true } })
  if (kind == null) throw new NotFoundError('TerritoryKind')
  const count = await db.territory.count({ where: { kindId: kind.id, congregationId } })
  const rows = await db.territory.findMany({
    where: { congregationId, number: { startsWith: kind.letter, mode: 'insensitive' } },
    select: { number: true },
  })
  const taken = new Set(rows.map(row => row.number.toUpperCase()))
  let next = count + 1
  while (taken.has(numberOf(kind.letter, next))) next += 1
  return numberOf(kind.letter, next)
}

const numberOf = (letter: string, position: number) => `${letter}${String(position).padStart(3, '0')}`
