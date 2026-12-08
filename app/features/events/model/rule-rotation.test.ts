import { describe, expect, it } from 'vitest'
import {
  absenceSwap,
  type Rotation,
  readRotation,
  shiftOneTurn,
  storeRotation,
  turnAt,
  turnIndex,
  weekIndex,
} from './rule-rotation'

// A turn in these tests is a plain string; the real turns are holders and answers, the rules are the same.
const rotation = (turns: (string | null)[], from: string, swaps: Record<string, number> = {}): Rotation<string> => ({
  turns,
  from,
  swaps,
})

describe('weekIndex', () => {
  it('is 0 for the week of the first day, whatever its weekday', () => {
    // 2026-12-05 is a Saturday: its week runs Monday 2026-11-30 to Sunday 2026-12-06.
    expect(weekIndex('2026-12-05', '2026-12-05')).toBe(0)
    expect(weekIndex('2026-11-30', '2026-12-05')).toBe(0)
    expect(weekIndex('2026-12-06', '2026-12-05')).toBe(0)
  })

  it('counts calendar weeks, so a Sunday and the Saturday before it are one week apart by one', () => {
    expect(weekIndex('2026-12-12', '2026-12-05')).toBe(1)
    expect(weekIndex('2026-12-13', '2026-12-05')).toBe(1)
    expect(weekIndex('2026-12-19', '2026-12-05')).toBe(2)
  })

  it('is negative for the weeks before the first one', () => {
    expect(weekIndex('2026-11-29', '2026-12-05')).toBe(-1)
    expect(weekIndex('2026-11-22', '2026-12-05')).toBe(-2)
  })

  it('does not depend on the time of day, summer time or the year end', () => {
    expect(weekIndex('2027-01-03', '2026-12-28')).toBe(0)
    expect(weekIndex('2027-01-04', '2026-12-28')).toBe(1)
    expect(weekIndex('2026-03-29', '2026-03-22')).toBe(1)
  })
})

describe('turnIndex', () => {
  it('loops over the list: week k takes turn k mod n', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05')
    expect([0, 1, 2, 3, 4, 5, 6].map(week => turnIndex(list, addWeeks('2026-12-05', week)))).toEqual([
      0, 1, 2, 0, 1, 2, 0,
    ])
  })

  it('loops backwards before the first week too, never a negative index', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05')
    expect(turnIndex(list, '2026-11-29')).toBe(2)
    expect(turnIndex(list, '2026-11-22')).toBe(1)
    expect(turnIndex(list, '2026-11-15')).toBe(0)
  })

  it('reads the same turn for a Saturday and a Sunday of the same week', () => {
    const list = rotation(['a', 'b'], '2026-12-05')
    expect(turnIndex(list, '2026-12-12')).toBe(turnIndex(list, '2026-12-13'))
  })
})

describe('turnAt', () => {
  it('is the turn of the week, or null when the turn is empty', () => {
    const list = rotation(['a', null, 'c'], '2026-12-05')
    expect(turnAt(list, '2026-12-05')).toBe('a')
    expect(turnAt(list, '2026-12-12')).toBeNull()
    expect(turnAt(list, '2026-12-19')).toBe('c')
  })

  it('keeps the position of an empty turn: the other weeks do not move', () => {
    const list = rotation(['a', null, 'c'], '2026-12-05')
    expect(turnAt(list, '2026-12-26')).toBe('a')
    expect(turnAt(list, '2027-01-02')).toBeNull()
  })

  it('is null for a list with no turn', () => {
    expect(turnAt(rotation([], '2026-12-05'), '2026-12-05')).toBeNull()
  })

  it('follows a swap record of its week before the turn of the list', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05', { '2026-12-07': 0 })
    expect(turnAt(list, '2026-12-12')).toBe('a')
    expect(turnAt(list, '2026-12-19')).toBe('c')
  })

  it('reads a swap record through any day of its week, its Monday being the key', () => {
    const list = rotation(['a', 'b'], '2026-12-05', { '2026-12-07': 0 })
    expect(turnAt(list, '2026-12-07')).toBe('a')
    expect(turnAt(list, '2026-12-13')).toBe('a')
  })
})

describe('absenceSwap', () => {
  // Turns of persons: 'a', 'b', 'c'. Names starting with 'x' are groups (not persons).
  const isPerson = (turn: string) => !turn.startsWith('x')
  const absentIn = (absent: string[]) => (turn: string) => absent.includes(turn)
  const swapFor = (list: Rotation<string>, day: string, absent: string[]) =>
    absenceSwap(list, day, absentIn(absent), isPerson)

  it('swaps the absent holder with the next turn: the next one holds this week, the absent one the next week', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05')
    // Week 0 is 'a' (absent): 'b' holds week 0, and 'a' takes 'b''s next turn, week 1.
    const swapped = swapFor(list, '2026-12-05', ['a'])
    expect(swapped).not.toBeNull()
    expect(swapped?.swaps).toEqual({ '2026-11-30': 1, '2026-12-07': 0 })
    expect(turnAt(swapped as Rotation<string>, '2026-12-05')).toBe('b')
    expect(turnAt(swapped as Rotation<string>, '2026-12-12')).toBe('a')
  })

  it('moves nobody else: the third turn keeps its week', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05')
    const swapped = swapFor(list, '2026-12-05', ['a']) as Rotation<string>
    expect(turnAt(swapped, '2026-12-19')).toBe('c')
    expect(turnAt(swapped, '2026-12-26')).toBe('a')
  })

  it('wraps around the end of the list', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05')
    // Week 2 is 'c' (absent): 'a' holds week 2, and 'c' takes 'a''s next turn, week 3.
    const swapped = swapFor(list, '2026-12-19', ['c']) as Rotation<string>
    expect(turnAt(swapped, '2026-12-19')).toBe('a')
    expect(turnAt(swapped, '2026-12-26')).toBe('c')
  })

  it('does nothing when the holder is not absent', () => {
    expect(swapFor(rotation(['a', 'b'], '2026-12-05'), '2026-12-05', ['b'])).toBeNull()
  })

  it('does nothing for a single-turn list: nobody can take its place', () => {
    expect(swapFor(rotation(['a'], '2026-12-05'), '2026-12-05', ['a'])).toBeNull()
  })

  it('does nothing for an empty turn', () => {
    expect(swapFor(rotation([null, 'b'], '2026-12-05'), '2026-12-05', ['b'])).toBeNull()
  })

  it('does nothing when the holder is a group or a text, which cannot be absent', () => {
    expect(swapFor(rotation(['xGroup', 'b'], '2026-12-05'), '2026-12-05', ['xGroup'])).toBeNull()
  })

  it('does nothing when the next turn is a group or a text', () => {
    expect(swapFor(rotation(['a', 'xGroup'], '2026-12-05'), '2026-12-05', ['a'])).toBeNull()
  })

  it('does nothing when the next person is absent too', () => {
    expect(swapFor(rotation(['a', 'b', 'c'], '2026-12-05'), '2026-12-05', ['a', 'b'])).toBeNull()
  })

  it('never re-evaluates a week that already carries a record', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05', { '2026-11-30': 1, '2026-12-07': 0 })
    expect(swapFor(list, '2026-12-05', ['b'])).toBeNull()
  })

  it('never moves a third person: a week swapped away from its turn is not swapped again', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05')
    const once = swapFor(list, '2026-12-05', ['a']) as Rotation<string>
    // 'a' is absent again on week 1, where it now holds the record: nothing changes.
    expect(swapFor(once, '2026-12-12', ['a'])).toBeNull()
  })

  it('does nothing when the week after already carries a record, so no third person is moved', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05', { '2026-12-07': 2 })
    expect(swapFor(list, '2026-12-05', ['a'])).toBeNull()
  })

  it('does not change the list it is given', () => {
    const list = rotation(['a', 'b', 'c'], '2026-12-05')
    swapFor(list, '2026-12-05', ['a'])
    expect(list.swaps).toEqual({})
  })
})

describe('shiftOneTurn', () => {
  it('moves the list one turn: the last turn comes first, every other turn moves down', () => {
    expect(shiftOneTurn(['Colline', 'Vallon', 'Rivière', 'Bois-Clair', 'Port'])).toEqual([
      'Port',
      'Colline',
      'Vallon',
      'Rivière',
      'Bois-Clair',
    ])
  })

  it('keeps a single turn as it is and an empty list empty', () => {
    expect(shiftOneTurn(['a'])).toEqual(['a'])
    expect(shiftOneTurn([])).toEqual([])
  })
})

describe('readRotation', () => {
  const readTurn = (stored: unknown) => (typeof stored === 'string' ? stored : null)

  it('reads a list, its first week and its swap records', () => {
    expect(readRotation({ turns: ['a', 'b'], from: '2026-12-05', swaps: { '2026-12-07': 0 } }, readTurn)).toEqual({
      turns: ['a', 'b'],
      from: '2026-12-05',
      swaps: { '2026-12-07': 0 },
    })
  })

  it('reads no swap record when there is none', () => {
    expect(readRotation({ turns: ['a'], from: '2026-12-05' }, readTurn)).toEqual({
      turns: ['a'],
      from: '2026-12-05',
      swaps: {},
    })
  })

  it('keeps the position of a turn it cannot read as an empty turn, never compacting the list', () => {
    expect(readRotation({ turns: ['a', { bad: true }, 'c'], from: '2026-12-05' }, readTurn)?.turns).toEqual([
      'a',
      null,
      'c',
    ])
  })

  it('drops the whole entry when it is not a list or its first week is not a day', () => {
    expect(readRotation({ turns: 'a', from: '2026-12-05' }, readTurn)).toBeNull()
    expect(readRotation({ turns: ['a'], from: '2026-02-30' }, readTurn)).toBeNull()
    expect(readRotation({ turns: ['a'] }, readTurn)).toBeNull()
    expect(readRotation('a', readTurn)).toBeNull()
    expect(readRotation(null, readTurn)).toBeNull()
  })

  it('drops the swap records that are not a day and a turn of the list', () => {
    expect(
      readRotation(
        {
          turns: ['a', 'b'],
          from: '2026-12-05',
          swaps: { '2026-12-07': 1, 'not-a-day': 0, '2026-12-14': 5, '2026-12-21': -1, '2026-12-28': 'x' },
        },
        readTurn,
      )?.swaps,
    ).toEqual({ '2026-12-07': 1 })
  })

  it('round-trips through storeRotation', () => {
    const list = rotation(['a', null, 'c'], '2026-12-05', { '2026-12-07': 2 })
    const stored = storeRotation(list, turn => turn)
    expect(readRotation(stored, readTurn)).toEqual(list)
  })

  it('stores no swap record key when there is none', () => {
    expect(storeRotation(rotation(['a'], '2026-12-05'), turn => turn)).toEqual({ turns: ['a'], from: '2026-12-05' })
  })
})

/** Adds whole weeks to a day, for the tests only. */
function addWeeks(day: string, weeks: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + weeks * 7)
  return date.toISOString().slice(0, 10)
}
