import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import { type EditedType, TerritoryTypeForm } from './TerritoryTypeForm'

const MARKETS: EditedType = {
  key: 'markets',
  name: 'Marchés',
  letter: 'M',
  isBuiltIn: false,
  mode: 'Zone',
  days: 30,
  isSurveyed: false,
  entrance: '',
  allowedRoleIds: [],
  zones: { drawn: 0, missing: 0 },
  out: 0,
  surveyed: 0,
}
const htmlOf = (over: Partial<EditedType> = {}, hasMapTiles = true) =>
  renderToStaticMarkup(
    createElement(TerritoryTypeForm, {
      type: { ...MARKETS, ...over },
      roles: [],
      hasMapTiles,
      phoneActive: false,
      errors: {},
      fetcher: { Form: 'form' } as never,
      id: 'type',
    }),
  )
/** The tag of a field, by its name. */
const field = (html: string, name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0] ?? ''

describe('TerritoryTypeForm', () => {
  it.each(['Entrance', 'Zone'] as const)('sends how the type is made: %s', mode => {
    expect(field(htmlOf({ mode }), 'mode')).toContain(`value="${mode}"`)
  })

  it('goes on sending the survey, which can’t be turned off once an entrance was found', () => {
    expect(field(htmlOf({ isSurveyed: true, entrance: 'Marché', surveyed: 2 }), 'survey')).toContain('value="on"')
    expect(field(htmlOf(), 'survey')).not.toContain('type="hidden"')
  })

  it('locks the letter of a type that has territories, and still sends it', () => {
    const letter = field(htmlOf({ zones: { drawn: 1, missing: 0 } }), 'letter')
    expect(letter.toLowerCase()).toContain('readonly')
    expect(letter).not.toContain('disabled=""')
    expect(field(htmlOf(), 'letter').toLowerCase()).not.toContain('readonly')
  })

  it('without a base map, offers zones only to a type already made by zone', () => {
    const zones = m.settings_territories_kind_mode_zone()
    expect(htmlOf({ mode: 'Entrance', isSurveyed: true, entrance: 'Marché' }, false)).not.toContain(`>${zones}<`)
    expect(htmlOf({}, false)).toContain(`>${zones}<`)
  })
})
