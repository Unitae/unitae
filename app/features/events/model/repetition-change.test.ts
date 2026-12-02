import { describe, expect, it } from 'vitest'
import { eventDatesOf } from './event-days'
import {
  type ComingEvent,
  changeStart,
  type EventState,
  planRepetitionChange,
  type RepetitionTerms,
  startOfChange,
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
    inPlace: false,
    kind: TIMED,
    after,
    movePrepared: false,
    timeZone: PARIS,
    now: NOW,
    ...options,
  })
}

const outcomes = (planned: ReturnType<typeof plan>) => planned.map(each => [each.id, each.outcome, each.day])

describe('startOfChange', () => {
  it('is the date asked when its week has nothing left to lose', () => {
    // Same weekday, a later one, or the week's event already before the date.
    expect(startOfChange('2026-12-02', 3, 3)).toBe('2026-12-02')
    expect(startOfChange('2026-12-02', 3, 5)).toBe('2026-12-02')
    expect(startOfChange('2026-12-03', 3, 1)).toBe('2026-12-03')
    expect(startOfChange('2026-11-30', 3, 1)).toBe('2026-11-30')
  })

  // User, 2026-12-02: that week keeps its event on Wednesday, and Mondays start on the 7th: no week is skipped.
  it('is the day after that week’s event when the new weekday falls before the date', () => {
    expect(startOfChange('2026-12-02', 3, 1)).toBe('2026-12-03')
    expect(startOfChange('2026-12-01', 3, 1)).toBe('2026-12-03')
    // Weeks run Monday to Sunday: Sunday to Saturday, from that Sunday.
    expect(startOfChange('2026-12-06', 0, 6)).toBe('2026-12-07')
  })
})

describe('changeStart', () => {
  const rule = { weekDay: 3, validFrom: '2026-12-02' }

  it('starts another repetition from a later date, and changes it in place from its first day or before', () => {
    expect(changeStart(rule, '2026-12-09', 3)).toEqual({ from: '2026-12-09', inPlace: false })
    expect(changeStart(rule, '2026-12-02', 5)).toEqual({ from: '2026-12-02', inPlace: true })
    expect(changeStart(rule, '2026-11-30', 5)).toEqual({ from: '2026-12-02', inPlace: true })
  })

  it('keeps its first event, so another starts after it, when the new weekday falls before its first day', () => {
    expect(changeStart(rule, '2026-12-02', 1)).toEqual({ from: '2026-12-03', inPlace: false })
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
    expect(outcomes(plan(events, MONDAY))).toEqual([[1, 'left', '2026-12-09']])
    expect(outcomes(plan(events, MONDAY, { movePrepared: true }))).toEqual([[1, 'follows', '2026-12-07']])
  })

  // The box is about moving (D57): what an event holds of its own it keeps, and the rest follows its repetition.
  it('gives a prepared event that does not move the new values without asking', () => {
    const events = [event(1, '2026-12-09', 'prepared')]
    expect(plan(events, WEDNESDAY)).toMatchObject([{ id: 1, outcome: 'follows', moves: false }])
    expect(plan(events, WEDNESDAY, { inPlace: true })).toMatchObject([{ id: 1, outcome: 'follows', moves: false }])
  })

  it('never moves one changed on its own, nor one with counts, asked or not', () => {
    const events = [event(1, '2026-12-09', 'own'), event(2, '2026-12-16', 'counted')]
    expect(outcomes(plan(events, MONDAY, { movePrepared: true }))).toEqual([
      [1, 'own', '2026-12-09'],
      [2, 'counted', '2026-12-16'],
    ])
  })

  it('leaves one already begun, or whose new time is already past', () => {
    // Today at 9:00, begun; tomorrow would go to today at 9:30, half an hour ago.
    const begun = { ...event(1, '2026-11-30', 'untouched', { ...MONDAY, startTime: '09:00' }) }
    expect(outcomes(plan([begun], { ...MONDAY, startTime: '14:00', endTime: '15:00' }))).toEqual([
      [1, 'past', '2026-11-30'],
    ])
    const tomorrow = event(2, '2026-12-01', 'untouched', { ...MONDAY, weekDay: 2 })
    expect(outcomes(plan([tomorrow], MONDAY))).toEqual([[2, 'past', '2026-12-01']])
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

  // One event per occurrence (the unique index): a day another of the repetition's events stands for is never taken twice.
  it('never gives two events the same occurrence', () => {
    // In place, one changed on its own already stands for that Monday; another repetition's days are not its own.
    const both = [event(1, '2026-12-09'), event(3, '2026-12-07', 'own')]
    expect(outcomes(plan(both, MONDAY, { inPlace: true }))).toEqual([
      [1, 'dropped', '2026-12-09'],
      [3, 'own', '2026-12-07'],
    ])
    expect(outcomes(plan(both, MONDAY))[0]).toEqual([1, 'follows', '2026-12-07'])
    expect(
      outcomes(plan([event(1, '2026-12-09'), event(2, '2026-12-10', 'prepared')], MONDAY, { movePrepared: true })),
    ).toEqual([
      [1, 'follows', '2026-12-07'],
      [2, 'left', '2026-12-10'],
    ])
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
