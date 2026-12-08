import { describe, expect, it } from 'vitest'
import { weekLayoutOf } from '~/features/display-board/model/week-agenda-sheet'

describe('weekLayoutOf', () => {
  it('reads the three options, each at its default when it is missing or unknown', () => {
    expect(weekLayoutOf({ emptyCells: 'grey', dayColumn: 'band', header: 'band' })).toEqual({
      emptyCells: 'grey',
      dayColumn: 'band',
      header: 'band',
    })
    expect(weekLayoutOf({ emptyCells: 'nope' })).toEqual({ emptyCells: 'white', dayColumn: 'plain', header: 'rule' })
    expect(weekLayoutOf(undefined)).toEqual({ emptyCells: 'white', dayColumn: 'plain', header: 'rule' })
  })
})
