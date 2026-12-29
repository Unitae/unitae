import * as m from '~/i18n/paraglide/messages'

/**
 * The types every congregation has, by their `TerritoryKind.key`. The only ones the code knows by name: any other
 * belongs to its congregation, and the code asks what it does (`kindGround`), never which one it is.
 */
export const TerritoryKindKey = {
  // biome-ignore-start lint/style/useNamingConvention: the stored keys
  Classical: 'Classical',
  Phone: 'Phone',
  Commerces: 'Commerces',
  // biome-ignore-end lint/style/useNamingConvention: the stored keys
} as const
export type TerritoryKindKey = (typeof TerritoryKindKey)[keyof typeof TerritoryKindKey]

/**
 * Which type of the congregation it is: `TerritoryKind.key`, unique in it. Addresses, forms, services and archives all
 * name a type by it. A built-in one is in `TerritoryKindKey`; what a congregation created has a key that means nothing.
 */
export type KindKey = string

/** A type as a page names it. A null `name` comes from the message catalogue, by `key`. */
export interface TerritoryKindRef {
  key: KindKey
  name: string | null
}

/** What the territories of a type are made from: homes, homes with phones, businesses, or the type's own entrance. */
export type KindGround = 'homes' | 'phones' | 'businesses' | 'own'

export function kindGround(key: KindKey): KindGround {
  if (key === TerritoryKindKey.Classical) return 'homes'
  if (key === TerritoryKindKey.Phone) return 'phones'
  if (key === TerritoryKindKey.Commerces) return 'businesses'
  return 'own'
}

// The names every congregation knew before it could create types, for as long as nobody renames them.
const PLURALS: Record<string, () => string> = {
  [TerritoryKindKey.Classical]: m.territories_type_classical,
  [TerritoryKindKey.Phone]: m.territories_type_phone,
  [TerritoryKindKey.Commerces]: m.territories_type_commerces,
  // biome-ignore-start lint/style/useNamingConvention: the stored keys
  Hotel: m.territories_type_hotel,
  Univ: m.territories_type_university,
  Laundromat: m.territories_type_laundromat,
  // biome-ignore-end lint/style/useNamingConvention: the stored keys
}

const SINGULARS: Record<string, () => string> = {
  [TerritoryKindKey.Phone]: m.territories_type_phone_singular,
  // biome-ignore-start lint/style/useNamingConvention: the stored keys
  Hotel: m.territories_type_hotel_singular,
  Univ: m.territories_type_university_singular,
  Laundromat: m.territories_type_laundromat_singular,
  // biome-ignore-end lint/style/useNamingConvention: the stored keys
}

/** The type's name for a list or a choice of types: "Hotels". */
export function kindName({ key, name }: TerritoryKindRef): string {
  return name ?? PLURALS[key]?.() ?? key
}

/** The type's name beside one territory: "Hotel". A name the congregation chose has one form. */
export function kindNameOfOne({ key, name }: TerritoryKindRef): string {
  return name ?? SINGULARS[key]?.() ?? kindName({ key, name })
}
