import { describe, expect, it } from 'vitest'
import { moveTurn, postedRotation, previewWeeks } from './rotation-editor'

describe('previewWeeks', () => {
  it('lists the Mondays of the six weeks from the current one, each with the turn it takes', () => {
    // Today is a Saturday, 2026-12-05: its week starts on Monday 2026-11-30.
    const weeks = previewWeeks({ turns: ['a', 'b', 'c'], from: '2026-12-05' }, '2026-12-05', 6)
    expect(weeks.map(week => week.day)).toEqual([
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
      '2027-01-04',
    ])
    // The week of the first day takes the first turn, then the list loops.
    expect(weeks.map(week => week.turn)).toEqual(['a', 'b', 'c', 'a', 'b', 'c'])
  })

  it('takes the turn of the week of the first day, then loops', () => {
    const weeks = previewWeeks({ turns: ['a', 'b'], from: '2026-12-07' }, '2026-12-07', 3)
    expect(weeks.map(week => week.turn)).toEqual(['a', 'b', 'a'])
  })

  it('shows an empty turn as null', () => {
    const weeks = previewWeeks({ turns: [null, 'b'], from: '2026-12-07' }, '2026-12-07', 2)
    expect(weeks.map(week => week.turn)).toEqual([null, 'b'])
  })

  it('is empty for a list with no turn', () => {
    expect(previewWeeks({ turns: [], from: '2026-12-07' }, '2026-12-07', 6).map(week => week.turn)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ])
  })
})

describe('moveTurn', () => {
  it('swaps a turn with its neighbour, up or down', () => {
    expect(moveTurn(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveTurn(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b'])
  })

  it('leaves the list as it is past either end', () => {
    expect(moveTurn(['a', 'b'], 0, -1)).toEqual(['a', 'b'])
    expect(moveTurn(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
  })
})

describe('postedRotation', () => {
  it('writes the first day and the turns in order, as the form posts them', () => {
    expect(JSON.parse(postedRotation('2026-12-05', ['a', null]))).toEqual({ from: '2026-12-05', turns: ['a', null] })
  })
})
