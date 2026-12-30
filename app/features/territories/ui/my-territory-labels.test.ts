import { describe, expect, it, vi } from 'vitest'

vi.mock('~/i18n/paraglide/runtime', async importOriginal => ({
  ...(await importOriginal<object>()),
  getLocale: () => 'fr',
}))

const { dueLabel, loanDay, territoryContentLine, territoryEntrancesLabel, territoryExtentLabel, territoryHoldings } =
  await import('./my-territory-labels')

const m = await import('~/i18n/paraglide/messages')

// Instants are built in UTC and read in the congregation's zone, so the runner's zone never leaks in.
const PARIS = 'Europe/Paris'
// Prefixes only: the year joins the date once the tests run in another year.
const DUE_ON = /^À rendre le 23 novembre/
const LATE_SINCE = /^En retard depuis le 3 sept\./

describe('loanDay', () => {
  const now = new Date(Date.UTC(2026, 10, 9, 12))

  it('reads the day in the congregation zone', () => {
    // 23:30 UTC on the 22nd is already the 23rd in Paris.
    expect(loanDay(new Date(Date.UTC(2026, 10, 22, 23, 30)), PARIS, 'short', now)).toBe('23 nov.')
  })

  it('adds the year for another year than the current one', () => {
    expect(loanDay(new Date(Date.UTC(2025, 8, 3, 10)), PARIS, 'short', now)).toBe('3 sept. 2025')
  })
})

describe('dueLabel', () => {
  it('says when to bring the territory back', () => {
    expect(dueLabel('due-soon', new Date(Date.UTC(2026, 10, 23, 10)), PARIS, 'long')).toMatch(DUE_ON)
  })

  it('says since when it is late', () => {
    expect(dueLabel('overdue', new Date(Date.UTC(2026, 8, 3, 10)), PARIS)).toMatch(LATE_SINCE)
  })
})

describe('what a territory holds', () => {
  const list = { homes: 139, phones: 0, entrances: 7, buildings: null }

  it('adds the surveyed buildings of a territory made by zone, none included', () => {
    expect(territoryContentLine('Classical', { ...list, buildings: 9 })).toBe('139 foyers · 9 bâtiments')
    expect(territoryContentLine('Commerces', { ...list, entrances: 0, buildings: 0 })).toBe('0 commerce · 0 bâtiment')
    expect(territoryExtentLabel({ ...list, buildings: 1 })).toBe('1 bâtiment prospecté')
  })

  it('keeps to its entrances for a list', () => {
    expect(territoryContentLine('Classical', list)).toBe('139 foyers')
    expect(territoryExtentLabel(list)).toBe('7 entrées')
  })
})

describe('a territory of a type the congregation created', () => {
  const none = { homes: 0, phones: 0, entrances: 0, buildings: 0 }
  const markets = { key: 'markets', name: 'Marchés' }

  it('is only its zone when nothing was surveyed in it, never « 0 entrée »', () => {
    expect(territoryContentLine('markets', none)).toBe(m.territories_content_zone_only())
    expect(territoryHoldings(markets, none)).toEqual(['Marchés'])
  })

  it('counts the entrances surveyed for it, once', () => {
    expect(territoryContentLine('markets', { ...none, entrances: 2, buildings: null })).toBe('2 entrées')
    expect(territoryHoldings(markets, { ...none, entrances: 2 })).toEqual(['Marchés', '2 entrées'])
  })

  it('leaves the built-in types their counts', () => {
    expect(territoryHoldings({ key: 'Classical', name: null }, none)).toEqual(['Porte à porte', '0 foyer', '0 entrée'])
  })
})

describe('territoryEntrancesLabel', () => {
  it('counts the entrances of a door-to-door territory, in the singular for one', () => {
    expect(territoryEntrancesLabel('Classical', 5)).toBe('5 entrées')
    expect(territoryEntrancesLabel('Classical', 1)).toBe('1 entrée')
  })

  it('says nothing when the count already is the entrances, or when there are none', () => {
    expect(territoryEntrancesLabel('Commerces', 5)).toBeNull()
    expect(territoryEntrancesLabel('Phone', 5)).toBeNull()
    expect(territoryEntrancesLabel('Classical', 0)).toBeNull()
  })
})
