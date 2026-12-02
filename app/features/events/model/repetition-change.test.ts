import { describe, expect, it } from 'vitest'
import { eventDatesOf } from './event-days'
import {
  type ComingEvent,
  changeStart,
  type EventState,
  planRepetitionChange,
  type RepetitionTerms,
  weeksDone,
} from './repetition-change'

const PARIS = 'Europe/Paris'
// Monday 30 November 2026, 10:00 in Paris.
const NOW = new Date('2026-11-30T09:00:00Z')
const WEDNESDAY: RepetitionTerms = { weekDay: 3, startTime: '09:30', endTime: '11:00' }
const MONDAY: RepetitionTerms = { ...WEDNESDAY, weekDay: 1 }
const TIMED = { wholeDays: false, durationDays: 1 }

function event(id: number, day: string, state: EventState = 'untouched', terms = WEDNESDAY): ComingEvent {
  return { id, occurrenceDay: day, state, ...eventDatesOf({ ...TIMED, ...terms }, day, PARIS) }
}

function plan(
  events: ComingEvent[],
  after: RepetitionTerms,
  options: Partial<Parameters<typeof planRepetitionChange>[0]> = {},
) {
  return planRepetitionChange({
    events,
    taken: [],
    end: null,
    kind: TIMED,
    after,
    movePrepared: false,
    timeZone: PARIS,
    now: NOW,
    ...options,
  })
}

const outcomes = (planned: ReturnType<typeof plan>) => planned.map(each => [each.id, each.outcome, each.day])

describe('changeStart', () => {
  const rule = { weekDay: 3, validFrom: '2026-09-02' }
  const start = (from: string, newWeekDay: number, of = rule) => changeStart(of, from, newWeekDay).from

  it('is the date asked when that week’s event is still to come on both days, or past on both', () => {
    expect(start('2026-12-02', 3)).toBe('2026-12-02')
    expect(start('2026-12-02', 5)).toBe('2026-12-02')
    expect(start('2026-11-30', 1)).toBe('2026-11-30')
    expect(start('2026-12-03', 1)).toBe('2026-12-03')
  })

  // User, 2026-12-02: that week keeps its event on Wednesday, and Mondays start on the 7th: no week is skipped.
  it('is the next Monday when the new weekday falls before the date and that week’s event after it', () => {
    expect(start('2026-12-02', 1)).toBe('2026-12-07')
    expect(start('2026-12-01', 1)).toBe('2026-12-07')
    // Weeks run Monday to Sunday: Sunday to Saturday, from that Sunday.
    expect(start('2026-12-06', 6, { ...rule, weekDay: 0 })).toBe('2026-12-07')
  })

  // One event a week: the same whether the job has made that week yet or not.
  it('is the next Monday when that week’s event is past and the new weekday is not', () => {
    expect(start('2026-12-03', 5)).toBe('2026-12-07')
    // Before its first day there is none that week: nothing to wait for.
    expect(start('2026-12-04', 5, { weekDay: 3, validFrom: '2026-12-04' })).toBe('2026-12-04')
  })

  it('changes it in place from its first day or before, and starts another after it', () => {
    const begins = { weekDay: 3, validFrom: '2026-12-02' }
    expect(changeStart(begins, '2026-12-09', 3)).toEqual({ from: '2026-12-09', inPlace: false })
    expect(changeStart(begins, '2026-12-02', 5)).toEqual({ from: '2026-12-02', inPlace: true })
    expect(changeStart(begins, '2026-11-30', 5)).toEqual({ from: '2026-12-02', inPlace: true })
    expect(changeStart(begins, '2026-12-02', 1)).toEqual({ from: '2026-12-07', inPlace: false })
  })
})

describe('weeksDone', () => {
  it('is the Sunday of the last week the repetition made, so its new weekday leaves no week out and brings none back', () => {
    // Made up to Tuesday 2 February: its last Thursday is 28 January, so the week of 1 February is still to make.
    expect(weeksDone('2027-02-02', 4)).toBe('2027-01-31')
    // Its last Monday is 1 February: that week is done, whatever the new weekday.
    expect(weeksDone('2027-02-02', 1)).toBe('2027-02-07')
    expect(weeksDone('2027-01-31', 0)).toBe('2027-01-31')
  })

  it('is none before any', () => {
    expect(weeksDone(null, 4)).toBeNull()
  })
})

describe('planRepetitionChange', () => {
  it('moves each untouched event to the new weekday of its own week, at the new hours', () => {
    const planned = plan([event(1, '2026-12-09'), event(2, '2026-12-16')], {
      weekDay: 1,
      startTime: '10:00',
      endTime: '11:30',
    })
    expect(outcomes(planned)).toEqual([
      [1, 'follows', '2026-12-07'],
      [2, 'follows', '2026-12-14'],
    ])
    expect(planned[0]).toMatchObject({
      moves: true,
      startDate: new Date('2026-12-07T09:00:00Z'),
      endDate: new Date('2026-12-07T10:30:00Z'),
      allDay: false,
    })
  })

  it('follows without moving when only its values change', () => {
    expect(plan([event(1, '2026-12-09')], WEDNESDAY)).toMatchObject([{ id: 1, outcome: 'follows', moves: false }])
  })

  it('moves prepared events only when asked', () => {
    const events = [event(1, '2026-12-09', 'prepared')]
    // It stays where it is, and stands for that week's Monday: the job makes no other.
    expect(outcomes(plan(events, MONDAY))).toEqual([[1, 'left', '2026-12-07']])
    expect(plan(events, MONDAY)[0]).toMatchObject({ link: 'next', startDate: events[0]?.startDate })
    expect(outcomes(plan(events, MONDAY, { movePrepared: true }))).toEqual([[1, 'follows', '2026-12-07']])
  })

  // The box is about moving (D57): what an event holds of its own it keeps, and the rest follows its repetition.
  it('gives a prepared event that does not move the new values without asking', () => {
    const events = [event(1, '2026-12-09', 'prepared')]
    expect(plan(events, WEDNESDAY)).toMatchObject([{ id: 1, outcome: 'follows', moves: false }])
  })

  it('never moves one changed on its own, nor one with counts, asked or not', () => {
    const events = [event(1, '2026-12-09', 'own'), event(2, '2026-12-16', 'counted')]
    expect(outcomes(plan(events, MONDAY, { movePrepared: true }))).toEqual([
      [1, 'own', '2026-12-07'],
      [2, 'counted', '2026-12-16'],
    ])
    // Nothing ever offers to move it: it keeps standing for its own day.
    expect(plan(events, MONDAY)[1]).toMatchObject({ link: 'same' })
  })

  it('leaves one already begun as it is, and one whose new time is past where it is', () => {
    // Today at 9:00, begun.
    const begun = event(1, '2026-11-30', 'untouched', { ...MONDAY, startTime: '09:00' })
    expect(plan([begun], { ...MONDAY, startTime: '14:00', endTime: '15:00' })).toMatchObject([
      { outcome: 'past', link: 'same', day: '2026-11-30' },
    ])
    // Tomorrow, which would go to today at 9:30, half an hour ago.
    const tomorrow = event(2, '2026-12-01', 'untouched', { ...MONDAY, weekDay: 2 })
    expect(plan([tomorrow], MONDAY)).toMatchObject([{ outcome: 'late', link: 'next', day: '2026-11-30' }])
  })

  // Its repetition ends before its new day: it stays where it was, never past the end.
  it('leaves one whose new day is after the end', () => {
    const events = [event(1, '2026-12-21', 'untouched', MONDAY), event(2, '2026-12-28', 'untouched', MONDAY)]
    const planned = plan(events, { ...MONDAY, weekDay: 5 }, { end: '2026-12-30' })
    expect(planned.map(each => [each.outcome, each.link])).toEqual([
      ['follows', 'next'],
      ['end', 'same'],
    ])
    expect(planned[1]?.startDate).toEqual(events[1]?.startDate)
  })

  // D75: an event of the kind at the new exact hours is the repetition's, so the one that would double it goes.
  it('drops an untouched one when the kind already has an event at its new exact hours, and leaves a prepared one', () => {
    const there = eventDatesOf({ ...TIMED, ...MONDAY }, '2026-12-07', PARIS)
    expect(outcomes(plan([event(1, '2026-12-09')], MONDAY, { taken: [there] }))).toEqual([[1, 'dropped', '2026-12-09']])
    expect(
      outcomes(plan([event(1, '2026-12-09', 'prepared')], MONDAY, { taken: [there], movePrepared: true })),
    ).toEqual([[1, 'left', '2026-12-09']])
    const elsewhere = eventDatesOf({ ...TIMED, ...MONDAY, startTime: '14:00', endTime: '15:00' }, '2026-12-07', PARIS)
    expect(outcomes(plan([event(1, '2026-12-09')], MONDAY, { taken: [elsewhere] }))).toEqual([
      [1, 'follows', '2026-12-07'],
    ])
  })

  // One event per occurrence (the unique index): a day one of its events stands for, or sits on, is never taken twice.
  it('never gives two events the same occurrence', () => {
    const own = event(3, '2026-12-07', 'own', MONDAY)
    expect(outcomes(plan([event(1, '2026-12-09'), own], MONDAY))).toEqual([
      [1, 'dropped', '2026-12-09'],
      [3, 'own', '2026-12-07'],
    ])
    // Two in one week: the one already there keeps its day, the other becomes an event of its own.
    const both = [event(1, '2026-12-07', 'untouched', MONDAY), event(2, '2026-12-10', 'prepared')]
    expect(plan(both, MONDAY, { movePrepared: true })).toMatchObject([
      { id: 1, outcome: 'follows', day: '2026-12-07', moves: false },
      { id: 2, outcome: 'left', link: 'none' },
    ])
    expect(plan([...both].reverse(), MONDAY, { movePrepared: true })).toMatchObject([
      { id: 2, outcome: 'left', link: 'none' },
      { id: 1, outcome: 'follows', day: '2026-12-07' },
    ])
  })

  it('counts the day one moved by hand sits on, as the job does', () => {
    const moved = { ...event(1, '2026-12-10', 'own'), ...eventDatesOf({ ...TIMED, ...MONDAY }, '2026-12-14', PARIS) }
    expect(outcomes(plan([moved, event(2, '2026-12-16')], MONDAY))).toEqual([
      [1, 'own', '2026-12-07'],
      [2, 'dropped', '2026-12-16'],
    ])
  })

  it('never drops an event that does not move for one at the same dates', () => {
    const there = event(1, '2026-12-09')
    expect(plan([there], WEDNESDAY, { taken: [there] })).toMatchObject([{ outcome: 'follows', moves: false }])
  })

  it('moves whole days to the new first day, over the kind’s length', () => {
    const week = { wholeDays: true, durationDays: 7 }
    const days = eventDatesOf({ ...week, startTime: '', endTime: '' }, '2026-12-07', PARIS)
    const planned = plan(
      [{ id: 1, occurrenceDay: '2026-12-07', state: 'untouched', ...days }],
      { weekDay: 2, startTime: '', endTime: '' },
      { kind: week },
    )
    expect(planned).toMatchObject([
      { id: 1, outcome: 'follows', day: '2026-12-08', allDay: true, startDate: new Date('2026-12-07T23:00:00Z') },
    ])
  })
})
