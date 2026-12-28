import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { TerritoryDisplaySection } from './TerritoryDisplaySection'

const OFF = {
  mapTabActivated: false,
  zoneListActivated: false,
  zoneCardListActivated: false,
  pmrActivated: false,
  hasMapTiles: true,
  hasMapArea: false,
}
const SWITCH = /<button[^>]*role="switch"[^>]*>/g
const ID = /\bid="([^"]+)"/
const CHECKBOX = /<input[^>]*type="checkbox"[^>]*>/g
const NAME = /\bname="([^"]+)"/

const htmlOf = (props: Partial<typeof OFF>) =>
  renderToStaticMarkup(createElement(TerritoryDisplaySection, { ...OFF, ...props }))

/** The names the form sends for its switched-on settings. */
const sent = (props: Partial<typeof OFF>) =>
  (htmlOf(props).match(CHECKBOX) ?? []).filter(tag => tag.includes(' checked')).map(tag => NAME.exec(tag)?.[1])

const switches = (props: Partial<typeof OFF>) => {
  const html = htmlOf(props)
  return (html.match(SWITCH) ?? []).map(tag => ({ id: ID.exec(tag)?.[1], on: tag.includes('aria-checked="true"') }))
}

it.each([
  ['mapTabActivated', 'map-tab-active'],
  ['zoneListActivated', 'zone-list-active'],
  ['zoneCardListActivated', 'zone-card-list-active'],
  ['pmrActivated', 'pmr-active'],
])('gives %s its own switch', (prop, id) => {
  expect(switches({ [prop]: true })).toHaveLength(4)
  expect(switches({ [prop]: true }).filter(({ on }) => on)).toEqual([{ id, on: true }])
  expect(sent({ [prop]: true })).toEqual([id])
})
