import { TerritoryKindKey } from '~/features/territories'
import * as m from '~/i18n/paraglide/messages'

type Mode = 'Entrance' | 'Zone'

/** What the page knows of a type's territories. */
export interface TypeUse {
  /** Its territories that have a zone, even one that isn't used now, and those that have none. */
  zones: { drawn: number; missing: number }
  /** Those a publisher has now. */
  out: number
  /** The entrances the survey found for it. */
  surveyed: number
}

export const territoriesOf = ({ zones }: Pick<TypeUse, 'zones'>) => zones.drawn + zones.missing

/** How the territories are made, then what the choice does to those there are. `saved` is null for a new type. */
export function typeModeLines(
  saved: Mode | null,
  mode: Mode,
  { zones: { drawn, missing }, surveyed }: Pick<TypeUse, 'zones' | 'surveyed'>,
  /** Whether the survey asks for the entrance its territories are made from: a type made only of zones has none. */
  hasEntrances: { before: boolean; now: boolean },
): string[] {
  if (mode === 'Entrance') {
    const territories = drawn + missing
    const back = saved === 'Zone' && territories > 0
    if (back && !hasEntrances.before && surveyed === 0) {
      return [
        m.settings_territory_types_mode_entrance(),
        m.settings_territory_types_no_addresses({ count: territories }),
      ]
    }
    return [
      m.settings_territory_types_mode_entrance(),
      ...(back && drawn > 0 ? [m.settings_territories_kind_zones_off()] : []),
    ]
  }
  return [
    hasEntrances.now ? m.settings_territory_types_mode_zone_surveyed() : m.settings_territory_types_mode_zone(),
    ...(saved === 'Entrance' && drawn > 0 ? [m.settings_territories_kind_zones_back({ count: drawn })] : []),
    ...(missing > 0 ? [m.settings_territories_kind_zones_missing({ count: missing })] : []),
  ]
}

/** Under the letter: the numbers it gives, or why it can't change any more. */
export function typeLetterLine(
  letter: string,
  { territories, isNew }: { territories: number; isNew: boolean },
): string {
  if (territories > 0) return m.settings_territory_types_letter_locked({ count: territories, letter })
  if (letter === '') return m.settings_territory_types_letter_hint()
  const numbers = { first: `${letter}001`, second: `${letter}002`, third: `${letter}003` }
  return isNew ? m.settings_territory_types_numbers_new(numbers) : m.settings_territory_types_numbers(numbers)
}

/** Which part of the survey the territories of a built-in type come from. */
export function typeSourceLine(key: string): string {
  if (key === TerritoryKindKey.Phone) return m.settings_territory_types_source_phones()
  if (key === TerritoryKindKey.Commerces) return m.settings_territory_types_source_businesses()
  return m.settings_territory_types_source_homes()
}

/** Everything that goes with a type, as the dialog says it before it is removed. */
export function typeRemovalLines(use: TypeUse & { entrance: string }): string[] {
  const territories = territoriesOf(use)
  if (territories === 0 && use.surveyed === 0) return [m.settings_territory_types_remove_unused()]
  return [
    ...(use.out > 0 ? [m.settings_territory_types_remove_out({ count: use.out })] : []),
    ...(territories > 0 ? [m.settings_territory_types_remove_territories({ count: territories })] : []),
    ...(use.surveyed > 0
      ? [m.settings_territory_types_remove_entrances({ count: use.surveyed, entrance: use.entrance })]
      : []),
    m.settings_territory_types_remove_final(),
  ]
}
