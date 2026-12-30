import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import { typeLetterLine, typeModeLines, typeRemovalLines } from './territory-type-lines'

const NOTHING = { zones: { drawn: 0, missing: 0 }, out: 0, surveyed: 0 }
const HAS = { before: true, now: true }

describe('what a choice does to the territories there are', () => {
  const use = { zones: { drawn: 2, missing: 3 }, surveyed: 0 }
  const missing = m.settings_territories_kind_zones_missing({ count: 3 })
  const entrance = m.settings_territory_types_mode_entrance()
  const zone = m.settings_territory_types_mode_zone_surveyed()

  it.each([
    ['nothing while made by entrance', 'Entrance', 'Entrance', [entrance]],
    ['the zones still to draw', 'Zone', 'Zone', [zone, missing]],
    [
      'the lists replaced by old zones',
      'Entrance',
      'Zone',
      [zone, m.settings_territories_kind_zones_back({ count: 2 }), missing],
    ],
    ['the lists and zones kept', 'Zone', 'Entrance', [entrance, m.settings_territories_kind_zones_off()]],
  ] as const)('says %s', (_, saved, mode, lines) => {
    expect(typeModeLines(saved, mode, use, HAS)).toEqual(lines)
  })

  it('says nothing of territories for a new type', () => {
    expect(typeModeLines(null, 'Zone', { ...NOTHING }, { before: false, now: false })).toEqual([
      m.settings_territory_types_mode_zone(),
    ])
  })

  it('warns that territories never surveyed have no address when they stop being zones', () => {
    const lines = typeModeLines('Zone', 'Entrance', use, { before: false, now: true })
    expect(lines).toEqual([entrance, m.settings_territory_types_no_addresses({ count: 5 })])
  })
})

describe('the line under the letter', () => {
  it('gives the numbers it makes, and says why it stays once a territory has it', () => {
    const numbers = { first: 'HT001', second: 'HT002', third: 'HT003' }
    expect(typeLetterLine('HT', { territories: 0, isNew: true })).toBe(m.settings_territory_types_numbers_new(numbers))
    expect(typeLetterLine('HT', { territories: 0, isNew: false })).toBe(m.settings_territory_types_numbers(numbers))
    expect(typeLetterLine('', { territories: 0, isNew: true })).toBe(m.settings_territory_types_letter_hint())
    expect(typeLetterLine('H', { territories: 3, isNew: false })).toBe(
      m.settings_territory_types_letter_locked({ count: 3, letter: 'H' }),
    )
  })
})

describe('what goes with a type', () => {
  it('counts the territories out, all of them, and the entrances, and says it is final', () => {
    const lines = typeRemovalLines({ zones: { drawn: 1, missing: 2 }, out: 2, surveyed: 14, entrance: 'Hôtel' })
    expect(lines).toEqual([
      m.settings_territory_types_remove_out({ count: 2 }),
      m.settings_territory_types_remove_territories({ count: 3 }),
      m.settings_territory_types_remove_entrances({ count: 14, entrance: 'Hôtel' }),
      m.settings_territory_types_remove_final(),
    ])
  })

  it('only says it would have to be made again when nothing was ever made with it', () => {
    expect(typeRemovalLines({ ...NOTHING, entrance: '' })).toEqual([m.settings_territory_types_remove_unused()])
  })
})
