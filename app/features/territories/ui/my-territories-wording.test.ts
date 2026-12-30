import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRoutesStub } from 'react-router'
import { describe, expect, it } from 'vitest'
import {
  groupByStreet,
  type HolderEntranceSource,
  toHolderEntrance,
} from '~/features/territories/model/holder-territory'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import MyTerritoryView from '~/features/territories/routes/my-territories/view'
import { HolderTerritoryBody } from '~/features/territories/ui/HolderTerritoryBody'
import { ZoneNotes } from '~/features/territories/ui/ZoneNotes'
import * as m from '~/i18n/paraglide/messages'
import { HolderTerritoryFacts } from './HolderLoan'
import { MyTerritoryRow } from './MyTerritoryRow'

const SURVEY = /bâtiment|prospect/i
const LOAN = { startDate: new Date(2026, 1, 1), lateDate: new Date(2026, 11, 1), pausedAt: null, status: 'on-time' }
// The survey's own count comes along, as if a query still read it.
const TOTALS = { homes: 12, phones: 0, entrances: 2, buildings: 9 }
const TERRITORY = {
  ...LOAN,
  ...TOTALS,
  territoryId: 1,
  number: 'T24',
  kind: { key: TerritoryKindKey.Classical, name: null },
  streets: ['Rue Voltaire'],
  moreStreets: 0,
  byPhone: false,
  campaignName: null,
}

const htmlOf = (Component: () => ReactNode) =>
  renderToStaticMarkup(createElement(createRoutesStub([{ path: '/', Component }])))

// The building survey is the territory servant's concern: its figures stay on the managers' pages.
it('tells publishers of households and entrances, never of surveyed buildings', () => {
  const row = () => createElement(MyTerritoryRow, { territory: TERRITORY, timeZone: 'Europe/Paris' } as never)
  const facts = () =>
    createElement(HolderTerritoryFacts, {
      kind: { key: TerritoryKindKey.Classical, name: null },
      totals: TOTALS,
      loan: LOAN,
      campaignName: null,
      byPhone: false,
      timeZone: 'Europe/Paris',
    } as never)

  for (const Component of [row, facts]) {
    const html = htmlOf(Component)
    expect(html).toContain('12 foyers')
    expect(html).toContain('2 entrées')
    expect(html).not.toMatch(SURVEY)
  }
})

describe('the page of a territory made by zone', () => {
  const MAP = { tiles: '/map/tiles/ed/{z}/{x}/{y}', area: null }
  const surveyed = {
    id: 1,
    homes: 12,
    phones: 0,
    isOpenEarly: null,
    isMailboxOpen: null,
    notes: '',
    shopKind: '',
    buildings: [{ number: '14', street: 'Rue Voltaire', zip: '69100', latitude: 45.76, longitude: 4.85 }],
  } as unknown as HolderEntranceSource
  const STREETS = groupByStreet([toHolderEntrance(surveyed, 'fr') ?? []].flat(), 'fr')
  const ZONE = [
    { lat: 45.75, lng: 4.84 },
    { lat: 45.75, lng: 4.86 },
    { lat: 45.77, lng: 4.86 },
  ]
  const page = (data: { map?: typeof MAP; streets?: typeof STREETS; zone?: null }) => {
    const streets = data.streets ?? []
    const loaderData = {
      territory: { id: 1, number: 'T24', kind: { key: TerritoryKindKey.Classical, name: null } },
      streets,
      totals: streets.length > 0 ? TOTALS : { homes: 0, phones: 0, entrances: 0, buildings: 0 },
      attribution: { id: 5, ...LOAN, byPhone: false, campaignName: null },
      showPhone: false,
      map: data.map ?? null,
      listShown: data.map == null || streets.length > 0,
      zone: data.zone === null ? null : ZONE,
      timeZone: 'Europe/Paris',
    }
    return htmlOf(() => createElement(MyTerritoryView, { loaderData } as never))
  }

  it('says nothing of the building survey, with or without addresses and a map', () => {
    for (const map of [MAP, undefined]) {
      for (const streets of [[], STREETS]) {
        const html = page({ map, streets })
        expect(html).toContain('T24')
        expect(html).not.toMatch(SURVEY)
      }
    }
  })

  it('announces the addresses in place of the map only when there are some', () => {
    expect(page({ streets: STREETS })).toContain(m.territory_zone_no_map_list())
    expect(page({})).toContain(m.territory_zone_no_map_view())
    expect(page({})).not.toContain(m.territory_zone_no_map_list())
  })

  const streetsWith = (over: Partial<HolderEntranceSource>) =>
    groupByStreet([toHolderEntrance({ ...surveyed, ...over }, 'fr') ?? []].flat(), 'fr')

  it('offers the notes over the map of a zone when there are some', () => {
    const title = m.my_territories_notes_title({ count: 1 })
    expect(page({ map: MAP, streets: streetsWith({ notes: 'Par la cour' }) })).toContain(title)
    expect(page({ map: MAP, streets: STREETS })).not.toContain(title)
    expect(page({ map: MAP, streets: streetsWith({ notes: 'Par la cour' }), zone: null })).not.toContain(title)
    // Without a map, the list takes its place and shows them.
    expect(page({ streets: streetsWith({ notes: 'Par la cour' }) })).not.toContain(title)
  })

  it('says so when nothing is known of a home, rather than an empty row', () => {
    const empty = { homes: null, phones: null }
    const nothing = m.my_territories_nothing_known()
    expect(page({ streets: streetsWith(empty) })).toContain(nothing)
    expect(page({ streets: streetsWith({ ...empty, notes: 'Par la cour' }) })).not.toContain(nothing)
    const doorbell = { access: TerritoryAccess.Doorbell, accesses: [] }
    expect(page({ streets: streetsWith({ ...empty, ...doorbell }) })).not.toContain(nothing)
    expect(page({ streets: STREETS })).not.toContain(nothing)
  })
})

it('offers the notes only where the page asks for them: not to those who manage territories', () => {
  const entrance = { id: 1, numbers: ['14'], street: 'Rue Voltaire', points: [], access: '', notes: 'Par la cour' }
  const body = (notesOfLoan?: number) =>
    htmlOf(() =>
      createElement(HolderTerritoryBody, {
        streets: [{ name: 'Rue Voltaire', entrances: [entrance] }],
        territoryType: TerritoryKindKey.Classical,
        showPhone: false,
        map: {
          tiles: '/map/tiles/ed/{z}/{x}/{y}',
          area: null,
          number: 'T24',
          zone: [
            { lat: 45.75, lng: 4.84 },
            { lat: 45.75, lng: 4.86 },
            { lat: 45.77, lng: 4.86 },
          ],
        },
        view: 'map',
        onViewChange: () => undefined,
        notesOfLoan,
      } as never),
    )
  const title = m.my_territories_notes_title({ count: 1 })

  expect(body(5)).toContain(title)
  expect(body()).not.toContain(title)
})

it('shows the button of the notes only while they are closed', () => {
  const entrance = { id: 1, numbers: ['14'], street: 'Rue Voltaire', notes: 'Par la cour' } as Parameters<
    typeof ZoneNotes
  >[0]['entrances'][number]
  const nothing = () => undefined
  const notes = (open: boolean) =>
    htmlOf(() =>
      createElement(ZoneNotes, { entrances: [entrance], open, onOpen: nothing, onClose: nothing, onSelect: nothing }),
    )

  expect(notes(false)).toContain(m.my_territories_notes_title({ count: 1 }))
  expect(notes(false)).not.toContain('Par la cour')
  expect(notes(true)).toContain('Par la cour')
  expect(notes(true)).toContain(m.my_territories_notes_close())
  // The button is what stands in the map's top left corner.
  expect(notes(false)).toContain('top-3 left-3')
  expect(notes(true)).not.toContain('top-3 left-3')
})
