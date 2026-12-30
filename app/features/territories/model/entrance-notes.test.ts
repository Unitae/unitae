import { describe, expect, it } from 'vitest'
import type { HolderEntrance } from '~/features/territories/model/holder-territory'
import { entrancesWithNotes, notesFingerprint, notesOpenByThemselves } from './entrance-notes'

const entrance = (id: number, notes: string) => ({ id, notes }) as HolderEntrance
const NOTES = [entrance(1, 'Sonner deux fois'), entrance(2, ''), entrance(3, 'Par la cour')]

it('keeps the entrances that have a note', () => {
  expect(entrancesWithNotes(NOTES).map(({ id }) => id)).toEqual([1, 3])
})

describe('notesFingerprint', () => {
  const before = notesFingerprint(NOTES)

  it('changes when a note is added, changed, removed or moves to another address', () => {
    const after = [
      [...NOTES, entrance(4, 'Chien')],
      [entrance(1, 'Sonner trois fois'), NOTES[2]],
      [NOTES[0]],
      [entrance(1, 'Par la cour'), entrance(3, 'Sonner deux fois')],
    ].map(notesFingerprint)

    expect(new Set([before, ...after]).size).toBe(5)
  })

  it('stays the same in another order, and with entrances that have none', () => {
    expect(notesFingerprint([NOTES[2], entrance(9, ''), NOTES[0]])).toBe(before)
  })

  it('is too short to say anything of the notes', () => {
    expect(before.length).toBeLessThan(8)
  })
})

describe('notesOpenByThemselves', () => {
  const page = { listShown: true, closed: null, fingerprint: 'a' }

  it('on a small screen, until closed and again once a note changes', () => {
    for (const listShown of [true, false]) {
      const small = { ...page, wide: false, listShown }
      expect(notesOpenByThemselves(small)).toBe(true)
      expect(notesOpenByThemselves({ ...small, closed: 'a' })).toBe(false)
      expect(notesOpenByThemselves({ ...small, closed: 'b' })).toBe(true)
    }
  })

  it('on a wide one, whenever the map is alone, and never beside the list that shows them', () => {
    expect(notesOpenByThemselves({ ...page, wide: true })).toBe(false)
    expect(notesOpenByThemselves({ ...page, wide: true, listShown: false, closed: 'a' })).toBe(true)
  })
})
