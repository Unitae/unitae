import type { TerritoryKindMode } from '~/database/generated/client'
import { TerritoryKindKey, type TerritoryKindRef } from './territory-kind.type'

/** A type with everything set on it. */
export interface TerritoryKind extends TerritoryKindRef {
  id: number
  /** One or two capitals that start the number suggested for its territories. */
  letter: string
  isBuiltIn: boolean
  mode: TerritoryKindMode
  durationDays: number
  /** Whether the building survey asks for its own entrance. */
  isSurveyed: boolean
  entranceName: string | null
}

const BUILT_IN_ORDER: string[] = [TerritoryKindKey.Classical, TerritoryKindKey.Phone, TerritoryKindKey.Commerces]

/** The built-in types first, then the congregation's, the oldest first. */
export function inKindOrder<T extends { id: number; key: string }>(kinds: readonly T[]): T[] {
  const rank = ({ key }: T) => {
    const index = BUILT_IN_ORDER.indexOf(key)
    return index === -1 ? BUILT_IN_ORDER.length : index
  }
  return [...kinds].sort((a, b) => rank(a) - rank(b) || a.id - b.id)
}
