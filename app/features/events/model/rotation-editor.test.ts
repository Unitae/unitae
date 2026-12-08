import { describe, expect, it } from 'vitest'
import { type DraftTurn, draftTurnOf, moveTurn, postedRotation, previewWeeks, turnValue } from './rotation-editor'

const value = <T>(turn: T): DraftTurn<T> => ({ kind: 'value', value: turn })
const blank = <T>(): DraftTurn<T> => ({ kind: 'blank' })
const removed = <T>(stored: T): DraftTurn<T> => ({ kind: 'removed', stored })

describe('draftTurnOf', () => {
  it('reads an unset turn as blank: an unfilled draft, not a warning', () => {
    expect(draftTurnOf<string>(null, () => true)).toEqual(blank())
  })

  it('reads a stored value still allowed as a value', () => {
    expect(draftTurnOf('a', () => true)).toEqual(value('a'))
  })

  it('reads a stored value no longer there as removed, keeping it until a choice is made', () => {
    expect(draftTurnOf('a', () => false)).toEqual(removed('a'))
  })
})

describe('turnValue', () => {
  it('gives the value of a turn that holds one, and nothing for a blank or a removed one', () => {
    expect(turnValue(value('a'))).toBe('a')
    expect(turnValue(blank<string>())).toBeNull()
    expect(turnValue(removed('a'))).toBeNull()
  })
})

describe('previewWeeks', () => {
  it('lists the Mondays of the six weeks from the current one, each with the turn it takes', () => {
    // Today is a Saturday, 2026-12-05: its week starts on Monday 2026-11-30.
    const weeks = previewWeeks({ turns: [value('a'), value('b'), value('c')], from: '2026-12-05' }, '2026-12-05', 6)
    expect(weeks.map(week => week.day)).toEqual([
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
      '2027-01-04',
    ])
    // The week of the first day takes the first turn, then the list loops.
    expect(weeks.map(week => week.turn)).toEqual([
      value('a'),
      value('b'),
      value('c'),
      value('a'),
      value('b'),
      value('c'),
    ])
  })

  it('takes the turn of the week of the first day, then loops', () => {
    const weeks = previewWeeks({ turns: [value('a'), value('b')], from: '2026-12-07' }, '2026-12-07', 3)
    expect(weeks.map(week => week.turn)).toEqual([value('a'), value('b'), value('a')])
  })

  it('keeps a blank turn blank and a removed turn removed, week by week', () => {
    const weeks = previewWeeks({ turns: [blank(), removed('b')], from: '2026-12-07' }, '2026-12-07', 2)
    expect(weeks.map(week => week.turn)).toEqual([blank(), removed('b')])
  })

  it('is empty for a list with no turn', () => {
    expect(previewWeeks({ turns: [], from: '2026-12-07' }, '2026-12-07', 2).map(week => week.turn)).toEqual([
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
  it('writes the first day and the turns in order: a blank turn as null, a removed one as its stored value', () => {
    const serialize = (turn: string) => ({ text: turn })
    const turns: DraftTurn<string>[] = [value('a'), blank(), removed('b')]
    expect(JSON.parse(postedRotation('2026-12-05', turns, serialize))).toEqual({
      from: '2026-12-05',
      turns: [{ text: 'a' }, null, { text: 'b' }],
    })
  })
})
