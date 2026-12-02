import { describe, expect, it } from 'vitest'
import { eventDatesOf } from './event-days'
import { planKindRule, planOccurrenceLinks, unreadableKind, withinValidity } from './recurrence-rule'

const ZONE = 'Europe/Paris'
// Thursday meetings at 19:00–20:45, seen on Monday 30 November 2026.
const kind = { weekDay: 4, startTime: '19:00', endTime: '20:45', generatedUntil: '2027-01-28' }
const TODAY = '2026-11-30'
const rule = { id: 7, weekDay: 4, startTime: '19:00', endTime: '20:45', validFrom: '2026-09-03', validUntil: null }

describe('planKindRule', () => {
  it('gives a recurring kind without a repetition one, from its first event, carrying its mark', () => {
    expect(planKindRule({ kind, rules: [], today: TODAY, firstEventDay: '2026-09-03' })).toEqual({
      kind: 'create',
      rule: {
        weekDay: 4,
        startTime: '19:00',
        endTime: '20:45',
        validFrom: '2026-09-03',
        generatedUntil: '2027-01-28',
      },
    })
  })

  it('starts it today when the kind has no event yet, or none before today', () => {
    expect(planKindRule({ kind, rules: [], today: TODAY, firstEventDay: null })).toMatchObject({
      rule: { validFrom: TODAY },
    })
    expect(planKindRule({ kind, rules: [], today: TODAY, firstEventDay: '2026-12-03' })).toMatchObject({
      rule: { validFrom: TODAY },
    })
  })

  it('leaves a repetition already in step with its kind', () => {
    expect(planKindRule({ kind, rules: [rule], today: TODAY, firstEventDay: '2026-09-03' })).toBeNull()
  })

  it('follows its kind’s new day and hours in place, while the kind still carries them', () => {
    const moved = { ...kind, weekDay: 3, startTime: '19:30' }
    expect(planKindRule({ kind: moved, rules: [rule], today: TODAY, firstEventDay: null })).toEqual({
      kind: 'update',
      rule: { id: 7, weekDay: 3, startTime: '19:30', endTime: '20:45' },
    })
    // Its end time alone.
    expect(
      planKindRule({ kind: { ...kind, endTime: '21:00' }, rules: [rule], today: TODAY, firstEventDay: null }),
    ).toEqual({ kind: 'update', rule: { id: 7, weekDay: 4, startTime: '19:00', endTime: '21:00' } })
  })

  it('ends the repetition the day before when its kind stops recurring, or drops one that never began', () => {
    const stopped = { ...kind, weekDay: null }
    expect(planKindRule({ kind: stopped, rules: [rule], today: TODAY, firstEventDay: null })).toEqual({
      kind: 'end',
      id: 7,
      validUntil: '2026-11-29',
    })
    // Begun yesterday: it ends, holding that one day.
    const yesterday = { ...rule, validFrom: '2026-11-29' }
    expect(planKindRule({ kind: stopped, rules: [yesterday], today: TODAY, firstEventDay: null })).toEqual({
      kind: 'end',
      id: 7,
      validUntil: '2026-11-29',
    })
    for (const validFrom of [TODAY, '2026-12-03']) {
      expect(
        planKindRule({ kind: stopped, rules: [{ ...rule, validFrom }], today: TODAY, firstEventDay: null }),
      ).toEqual({ kind: 'remove', id: 7 })
    }
  })

  it('reads only the repetitions still in force, and never touches a kind holding several', () => {
    const ended = { ...rule, id: 6, validUntil: '2026-10-31' }
    expect(planKindRule({ kind, rules: [ended], today: TODAY, firstEventDay: '2026-09-03' })).toMatchObject({
      kind: 'create',
      rule: { validFrom: TODAY },
    })
    const other = { ...rule, id: 8, weekDay: 0 }
    expect(
      planKindRule({ kind: { ...kind, weekDay: 2 }, rules: [rule, other], today: TODAY, firstEventDay: null }),
    ).toBeNull()
  })

  it('creates nothing for a kind that does not recur', () => {
    expect(planKindRule({ kind: { ...kind, weekDay: null }, rules: [], today: TODAY, firstEventDay: null })).toBeNull()
  })
})

describe('withinValidity', () => {
  it('holds both ends, and no end while open-ended', () => {
    const bounded = { validFrom: '2026-12-10', validUntil: '2027-01-07' }
    expect(['2026-12-09', '2026-12-10', '2027-01-07', '2027-01-08'].map(day => withinValidity(bounded, day))).toEqual([
      false,
      true,
      true,
      false,
    ])
    expect(withinValidity({ validFrom: '2026-12-10', validUntil: null }, '2030-01-01')).toBe(true)
  })
})

describe('unreadableKind', () => {
  const hours = { ...kind, wholeDays: false }
  it('names a weekday outside 0 to 6 and hours that are not HH:MM, never a kind that does not recur', () => {
    expect(unreadableKind(hours)).toBeNull()
    expect(unreadableKind({ ...hours, weekDay: 7 })).toBe('weekday')
    expect(unreadableKind({ ...hours, weekDay: 1.5 })).toBe('weekday')
    expect(unreadableKind({ ...hours, startTime: '7pm' })).toBe('hours')
    expect(unreadableKind({ ...hours, endTime: '24:00' })).toBe('hours')
    expect(unreadableKind({ ...hours, weekDay: null, startTime: '7pm' })).toBeNull()
  })

  it('reads no hours on a kind of whole days', () => {
    expect(unreadableKind({ ...hours, wholeDays: true, startTime: '', endTime: '' })).toBeNull()
  })
})

const timed = { wholeDays: false, durationDays: 1, startTime: '19:00', endTime: '20:45' }
/** An event of the kind on `day` at its hours, or at others. */
const event = (id: number, day: string, hours: Partial<typeof timed> = {}) => ({
  id,
  ...eventDatesOf({ ...timed, ...hours }, day, ZONE),
})

describe('planOccurrenceLinks', () => {
  const input = { rule, kind: timed, timeZone: ZONE, held: new Set<string>() }

  it('links each event on the repetition’s day to its occurrence, and leaves the other days alone', () => {
    const links = planOccurrenceLinks({
      ...input,
      events: [event(1, '2026-12-03'), event(2, '2026-12-02'), event(3, '2026-12-10')],
    })
    expect(links).toEqual([
      { id: 1, occurrenceDay: '2026-12-03' },
      { id: 3, occurrenceDay: '2026-12-10' },
    ])
  })

  // An event made by hand at other hours is an event of its own (user, 2026-12-02): the repetition makes its own.
  it('leaves an event at other hours unlinked, an event of its own', () => {
    const links = planOccurrenceLinks({
      ...input,
      events: [event(1, '2026-12-03', { startTime: '18:30' }), event(2, '2026-12-10')],
    })
    expect(links).toEqual([{ id: 2, occurrenceDay: '2026-12-10' }])
  })

  it('links one event per occurrence: an occurrence already held, and a second event the same day, stay unlinked', () => {
    const links = planOccurrenceLinks({
      ...input,
      held: new Set(['2026-12-03']),
      events: [event(1, '2026-12-03'), event(3, '2026-12-10'), event(2, '2026-12-10')],
    })
    expect(links).toEqual([{ id: 2, occurrenceDay: '2026-12-10' }])
  })

  it('links only an event at its exact hours: its end and its whole-day flag count too', () => {
    expect(planOccurrenceLinks({ ...input, events: [event(1, '2026-12-03', { endTime: '20:00' })] })).toEqual([])
    const whole = { wholeDays: true, durationDays: 1, startTime: '', endTime: '' }
    const days = eventDatesOf(whole, '2026-11-30', ZONE)
    const monday = { ...rule, weekDay: 1 }
    const at = (allDay: boolean) =>
      planOccurrenceLinks({ ...input, rule: monday, kind: whole, events: [{ id: 1, ...days, allDay }] })
    expect(at(true)).toEqual([{ id: 1, occurrenceDay: '2026-11-30' }])
    expect(at(false)).toEqual([])
  })

  it('links nothing outside the repetition’s validity', () => {
    const bounded = { ...rule, validFrom: '2026-12-10', validUntil: '2026-12-17' }
    const links = planOccurrenceLinks({
      ...input,
      rule: bounded,
      events: [event(1, '2026-12-03'), event(2, '2026-12-10'), event(3, '2026-12-24')],
    })
    expect(links.map(link => link.id)).toEqual([2])
  })

  it('reads a whole-days kind by its first day and its length, never by hours', () => {
    const week = { wholeDays: true, durationDays: 7, startTime: '', endTime: '' }
    const monday = { ...rule, weekDay: 1 }
    const links = planOccurrenceLinks({
      ...input,
      rule: monday,
      kind: week,
      events: [
        { id: 1, ...eventDatesOf(week, '2026-11-30', ZONE) },
        // A day longer, made so by hand (D59): not the repetition's week, an event of its own.
        { id: 2, ...eventDatesOf(week, '2026-12-07', ZONE, '2026-12-14') },
      ],
    })
    expect(links).toEqual([{ id: 1, occurrenceDay: '2026-11-30' }])
  })
})
