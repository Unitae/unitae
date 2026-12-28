import { describe, expect, it } from 'vitest'
import type { EditorEntrance } from '~/features/territories/model/editor-entrance.type'
import { zoneChanges } from './zone-changes'

const ZONE = [
  { lat: 45, lng: 4 },
  { lat: 45, lng: 4.1 },
  { lat: 45.1, lng: 4.1 },
  { lat: 45.1, lng: 4 },
]
const entrance = (id: number, latitude: number | null = 45.05) =>
  ({ id, latitude, longitude: 4.05, address: { number: String(id), street: 'rue Voltaire' } }) as EditorEntrance
const [t07, t22] = [
  { id: 7, number: 'T07', drawn: true },
  { id: 22, number: 'T22', drawn: false },
]

describe('zoneChanges', () => {
  it('groups what enters by where it comes from, and what leaves by where it goes', () => {
    const preview = {
      entrances: [entrance(1), entrance(2), entrance(3), entrance(4)],
      entering: [
        { id: 2, from: [] },
        { id: 3, from: [t22] },
        { id: 4, from: [t22] },
      ],
      leaving: [
        { entrance: entrance(5, 46), to: null },
        { entrance: entrance(6, 46), to: t07 },
        { entrance: entrance(8), to: null },
        { entrance: entrance(9, null), to: null },
      ],
    }

    expect(zoneChanges(preview, ZONE)).toEqual({
      entering: ['2 rue Voltaire'],
      taken: [{ from: t22, addresses: ['3 rue Voltaire', '4 rue Voltaire'] }],
      leaving: ['5 rue Voltaire', '9 rue Voltaire'],
      unfit: ['8 rue Voltaire'],
      passing: [{ to: t07, addresses: ['6 rue Voltaire'] }],
    })
  })
})
