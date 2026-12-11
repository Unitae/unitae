import { describe, expect, it } from 'vitest'
import { changesGroupListing, type GroupListing } from './group-listing.server'

const listed: GroupListing = {
  firstname: 'Alice',
  lastname: 'Martin',
  publisherGroupId: 7,
  isPublisher: true,
  leftAt: null,
  inactiveAt: null,
  anonymizedAt: null,
}

describe('changesGroupListing', () => {
  it('sees no change when every listed value is the same', () => {
    expect(changesGroupListing(listed, { ...listed })).toBe(false)
  })

  // The group lists whether someone has left or is inactive, not since when (#865 lets that date be corrected).
  it('sees no change when only the date someone left or became inactive moves', () => {
    const away = { ...listed, leftAt: new Date('2026-03-01T12:00:00Z'), inactiveAt: new Date('2026-02-01T12:00:00Z') }

    expect(
      changesGroupListing(away, {
        ...away,
        leftAt: new Date('2026-04-01T12:00:00Z'),
        inactiveAt: new Date('2025-11-01T12:00:00Z'),
      }),
    ).toBe(false)
  })

  it.each([
    ['first name', { firstname: 'Alicia' }],
    ['last name', { lastname: 'Durand' }],
    ['group', { publisherGroupId: 8 }],
    ['no group', { publisherGroupId: null }],
    ['publisher status', { isPublisher: false }],
    ['leaving', { leftAt: new Date('2026-05-01T12:00:00Z') }],
    ['inactivity', { inactiveAt: new Date('2026-05-01T12:00:00Z') }],
    ['anonymising', { anonymizedAt: new Date('2026-05-01T12:00:00Z') }],
  ])('sees a change of %s', (_what, change) => {
    expect(changesGroupListing(listed, { ...listed, ...change })).toBe(true)
  })

  it('sees someone active again', () => {
    const inactive = { ...listed, inactiveAt: new Date('2026-03-01T12:00:00Z') }

    expect(changesGroupListing(inactive, { ...inactive, inactiveAt: null })).toBe(true)
  })
})
