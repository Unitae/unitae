import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRoutesStub } from 'react-router'
import { expect, it } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { HolderTerritoryFacts } from './HolderLoan'
import { MyTerritoryRow } from './MyTerritoryRow'

const SURVEY = /bâtiment|prospect/i
const LOAN = { startDate: new Date(2026, 1, 1), lateDate: new Date(2026, 11, 1), pausedAt: null, status: 'on-time' }
const TOTALS = { homes: 12, phones: 0, entrances: 2 }
const TERRITORY = {
  ...LOAN,
  ...TOTALS,
  territoryId: 1,
  number: 'T24',
  type: TerritoryKindKey.Classical,
  streets: ['Rue Voltaire'],
  moreStreets: 0,
  byPhone: false,
  campaignName: null,
}

// The building survey is the territory servant's concern: its figures stay on the managers' pages.
it('tells publishers of households and entrances, never of surveyed buildings', () => {
  const row = () => createElement(MyTerritoryRow, { territory: TERRITORY, timeZone: 'Europe/Paris' } as never)
  const facts = () =>
    createElement(HolderTerritoryFacts, {
      type: TerritoryKindKey.Classical,
      totals: TOTALS,
      loan: LOAN,
      campaignName: null,
      byPhone: false,
      timeZone: 'Europe/Paris',
    } as never)

  for (const Component of [row, facts]) {
    const html = renderToStaticMarkup(createElement(createRoutesStub([{ path: '/', Component }])))
    expect(html).toContain('12 foyers')
    expect(html).toContain('2 entrées')
    expect(html).not.toMatch(SURVEY)
  }
})
