import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import { kindModeLines } from './TerritoryKindMode'
import { TerritoryKindSettingsList } from './TerritoryKindSettingsList'

const htmlOf = (hasMapTiles: boolean, mode: 'Entrance' | 'Zone' = 'Entrance') =>
  renderToStaticMarkup(
    createElement(TerritoryKindSettingsList, {
      kinds: [{ id: 1, key: 'Classical', name: null, mode, zones: { drawn: 0, missing: 0 }, allowedRoleIds: [] }],
      roles: [],
      phoneTypeActivated: false,
      hasMapTiles,
    }),
  )
const MODE = /name="kind-mode-Classical" value="(\w+)"/

describe('the choice between entrances and zones', () => {
  it.each(['Entrance', 'Zone'] as const)('sends how the type is made: %s', mode => {
    expect(MODE.exec(htmlOf(true, mode))?.[1]).toBe(mode)
  })

  it('is not offered without a base map, which is said', () => {
    expect(htmlOf(false)).not.toContain('kind-mode-')
    expect(htmlOf(false)).toContain(m.settings_territories_kind_mode_no_map())
    expect(htmlOf(true)).not.toContain(m.settings_territories_kind_mode_no_map())
  })

  it('stays for a type already made by zone, so that it can go back to entrances', () => {
    expect(MODE.exec(htmlOf(false, 'Zone'))?.[1]).toBe('Zone')
  })
})

describe('what a choice does to the territories there are', () => {
  const zones = { drawn: 2, missing: 3 }
  const missing = m.settings_territories_kind_zones_missing({ count: 3 })

  it.each([
    ['nothing while made by entrance', 'Entrance', 'Entrance', []],
    ['the zones still to draw', 'Zone', 'Zone', [missing]],
    [
      'the lists replaced by old zones',
      'Entrance',
      'Zone',
      [m.settings_territories_kind_zones_back({ count: 2 }), missing],
    ],
    ['the lists and zones kept', 'Zone', 'Entrance', [m.settings_territories_kind_zones_off()]],
  ] as const)('says %s', (_, saved, mode, lines) => {
    expect(kindModeLines(saved, mode, zones)).toEqual(lines)
  })

  it('says nothing where there is nothing to say', () => {
    expect(kindModeLines('Entrance', 'Zone', { drawn: 0, missing: 0 })).toEqual([])
    expect(kindModeLines('Zone', 'Entrance', { drawn: 0, missing: 3 })).toEqual([])
  })
})
