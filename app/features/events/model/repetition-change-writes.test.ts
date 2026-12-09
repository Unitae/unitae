import { describe, expect, it } from 'vitest'
import type { PlannedEvent } from './repetition-change'
import { eventStateOf } from './repetition-change'
import {
  changeCounts,
  dayAfter,
  dayBefore,
  deletedDays,
  eventWrites,
  markAfterChange,
  valueHolders,
} from './repetition-change-writes'

const WEDNESDAY = { weekDay: 3, validFrom: '2026-09-02' }

function planned(
  id: number,
  outcome: PlannedEvent['outcome'],
  link: PlannedEvent['link'],
  moves = false,
): PlannedEvent {
  return {
    id,
    outcome,
    link,
    moves,
    day: '2026-12-09',
    startDate: new Date('2026-12-09T09:00:00Z'),
    endDate: new Date('2026-12-09T10:00:00Z'),
    allDay: false,
  }
}

describe('eventWrites', () => {
  it('drops the dropped, lets go of every event that does not stay on its day, and marks those that stay on their own', () => {
    const writes = eventWrites([
      planned(1, 'dropped', 'none'),
      planned(2, 'follows', 'next', true),
      planned(3, 'left', 'same'),
      planned(4, 'left', 'none'),
      planned(5, 'own', 'same'),
    ])
    expect(writes.drop).toEqual([1])
    expect(writes.loose).toEqual([2, 4])
    expect(writes.own).toEqual([3])
    expect(writes.relink.map(event => event.id)).toEqual([2])
  })
})

describe('changeCounts', () => {
  it('counts the events that moved, those that stay on their own, and those dropped', () => {
    expect(
      changeCounts([
        planned(1, 'follows', 'next', true),
        planned(2, 'follows', 'next', false),
        planned(3, 'late', 'same'),
        planned(4, 'dropped', 'none'),
        planned(5, 'counted', 'same'),
      ]),
    ).toEqual({ moved: 1, left: 1, dropped: 1 })
  })
})

describe('valueHolders', () => {
  it('finds the events still holding the repetition’s old name and format', () => {
    const holders = valueHolders(
      [
        { id: 1, name: 'Cleaning', format: null },
        { id: 2, name: 'Own name', format: null },
        { id: 3, name: 'Cleaning', format: 'x' },
      ],
      { name: 'Cleaning', format: null },
    )
    expect([...holders.renamed]).toEqual([1, 3])
    expect([...holders.formatted]).toEqual([1, 2])
  })
})

describe('markAfterChange', () => {
  it('is none when nothing was made', () => {
    expect(markAfterChange(null, WEDNESDAY)).toBeNull()
  })

  it('keeps a mark before the first day of the repetition: nothing of it was made', () => {
    expect(markAfterChange('2026-08-30', WEDNESDAY)).toBe('2026-08-30')
  })

  it('is the Sunday of the last week the old weekday made an event of', () => {
    expect(markAfterChange('2027-02-02', { weekDay: 4, validFrom: '2026-09-02' })).toBe('2027-01-31')
  })
})

describe('dayBefore and dayAfter', () => {
  it('are the calendar days either side of a repetition’s edge, across a month end', () => {
    expect(dayBefore('2026-09-01')).toBe('2026-08-31')
    expect(dayAfter('2026-02-28')).toBe('2026-03-01')
  })
})

describe('deletedDays', () => {
  const rule = { weekDay: 3, validFrom: '2026-09-02', validUntil: null, generatedUntil: '2026-12-02' }

  it('lists the days of its weekday it made nothing for, up to its mark, from the change on', () => {
    expect(deletedDays(rule, '2026-11-01', new Set())).toEqual([
      '2026-11-04',
      '2026-11-11',
      '2026-11-18',
      '2026-11-25',
      '2026-12-02',
    ])
  })

  it('leaves out the days whose week has an event, and none before the first day', () => {
    // The week of 11 November (Sunday 15 November) has its event.
    expect(deletedDays(rule, '2026-11-01', new Set(['2026-11-15']))).toEqual([
      '2026-11-04',
      '2026-11-18',
      '2026-11-25',
      '2026-12-02',
    ])
    expect(deletedDays({ ...rule, validFrom: '2026-11-18' }, '2026-11-01', new Set())).toEqual([
      '2026-11-18',
      '2026-11-25',
      '2026-12-02',
    ])
  })

  it('is empty when nothing was made', () => {
    expect(deletedDays({ ...rule, generatedUntil: null }, '2026-11-01', new Set())).toEqual([])
  })
})

describe('eventStateOf', () => {
  it('reads an event with counts as counted first, then one changed on its own, then untouched or prepared', () => {
    expect(eventStateOf({ counted: true, changedOnce: true, untouched: true })).toBe('counted')
    expect(eventStateOf({ counted: false, changedOnce: true, untouched: true })).toBe('own')
    expect(eventStateOf({ counted: false, changedOnce: false, untouched: true })).toBe('untouched')
    expect(eventStateOf({ counted: false, changedOnce: false, untouched: false })).toBe('prepared')
  })
})
