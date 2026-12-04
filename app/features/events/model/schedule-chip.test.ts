import { describe, expect, it } from 'vitest'

import type { ScheduleChip } from './programme-list.type'
import { chipStatus, hiddenTypes, shownTypes } from './schedule-chip'

const chip = (overrides: Partial<ScheduleChip>): ScheduleChip => ({
  id: 1,
  name: null,
  kind: 'programme',
  published: false,
  total: 7,
  filled: 0,
  absent: 0,
  holder: null,
  mayPublish: false,
  ...overrides,
})

describe('a schedule chip’s state', () => {
  it('says what is left to do on a draft', () => {
    expect(chipStatus(chip({ total: 0 }))).toEqual({ tone: 'neutral', state: 'empty' })
    expect(chipStatus(chip({ total: 1 }))).toEqual({ tone: 'neutral', state: 'open' })
    expect(chipStatus(chip({ total: 7 }))).toEqual({ tone: 'neutral', state: 'count' })
    expect(chipStatus(chip({ total: 7, filled: 5 }))).toEqual({ tone: 'warning', state: 'count' })
    expect(chipStatus(chip({ total: 7, filled: 7 }))).toEqual({ tone: 'warning', state: 'to-publish' })
  })

  it('says published, or who holds its one slot, once published', () => {
    expect(chipStatus(chip({ published: true, filled: 7 }))).toEqual({ tone: 'success', state: 'published' })
    expect(chipStatus(chip({ published: true, total: 1, filled: 1, holder: { group: 'Sud' } }))).toEqual({
      tone: 'success',
      state: 'holder',
    })
    expect(chipStatus(chip({ published: true, filled: 5 }))).toEqual({ tone: 'warning', state: 'published-count' })
    // Published with nothing in it (a duties schedule may be): nothing is left to fill.
    expect(chipStatus(chip({ published: true, total: 0 }))).toEqual({ tone: 'success', state: 'published' })
  })

  // The settled rule: an absent assignee is a warning on a draft, danger once published.
  it('says someone is absent above all, a warning on a draft and danger once published', () => {
    expect(chipStatus(chip({ filled: 7, absent: 1 }))).toEqual({ tone: 'warning', state: 'absent' })
    expect(chipStatus(chip({ published: true, filled: 7, absent: 2 }))).toEqual({ tone: 'danger', state: 'absent' })
  })
})

describe('the remembered « Types »', () => {
  const kinds = [1, 2, 3, 4]

  it('remembers the types hidden, so a type created later shows', () => {
    expect(hiddenTypes(kinds, ['1', '3'], [])).toEqual([2, 4])
    expect(hiddenTypes(kinds, [], [2])).toEqual([])
    expect(shownTypes([...kinds, 5], [2, 4])).toEqual(['1', '3', '5'])
  })

  // A private type offered only while its events are shown (listKindChoices) stays hidden when it is not offered.
  it('keeps hidden a type remembered as such that is not offered right now', () => {
    expect(hiddenTypes(kinds, ['1'], [9, 2])).toEqual([9, 2, 3, 4])
    expect(hiddenTypes(kinds, ['1'], 'nonsense')).toEqual([2, 3, 4])
  })

  it('filters nothing when nothing, or everything, was hidden, or when the memory does not read', () => {
    expect(shownTypes(kinds, [])).toBeNull()
    expect(shownTypes(kinds, kinds)).toBeNull()
    expect(shownTypes(kinds, 'nonsense')).toBeNull()
    expect(shownTypes(kinds, [9])).toBeNull()
  })
})
