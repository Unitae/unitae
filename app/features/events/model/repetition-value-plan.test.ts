import { describe, expect, it } from 'vitest'
import type { ComingEvent, PlannedEvent } from './repetition-change'
import { countValuePlan, decideAnswer, decideDuty, reachedEvents, type ValuePlan } from './repetition-value-plan'

const ANSWER = { value: 'Hall', memberId: null }
const OTHER = { value: 'Garden', memberId: null }
const PERSON = { kind: 'person' as const, id: 7 }
const GROUP = { kind: 'group' as const, id: 2 }

describe('decideAnswer', () => {
  const base = { given: true, untouched: false, old: ANSWER, now: OTHER, own: null }

  it('changes nothing for an event the list reaches when the answer is the same before and after', () => {
    expect(decideAnswer({ ...base, now: ANSWER })).toBe('none')
  })

  it('replaces an event’s answer when it still holds the old one, or is untouched and holds none', () => {
    expect(decideAnswer({ ...base, own: ANSWER })).toBe('replaced')
    expect(decideAnswer({ ...base, untouched: true })).toBe('replaced')
  })

  it('keeps an answer an untouched event holds that is neither the old one nor none', () => {
    expect(decideAnswer({ ...base, untouched: true, own: OTHER })).toBe('kept')
  })

  it('keeps an event’s own answer that is not the old one, and never replaces a prepared event with none', () => {
    expect(decideAnswer({ ...base, own: OTHER })).toBe('kept')
    expect(decideAnswer({ ...base, untouched: false, own: null })).toBe('kept')
  })

  it('only counts an event the list does not reach: kept when it differs from the list, nothing otherwise', () => {
    expect(decideAnswer({ ...base, given: false, own: OTHER, now: ANSWER })).toBe('kept')
    expect(decideAnswer({ ...base, given: false, own: ANSWER, now: ANSWER })).toBe('none')
    expect(decideAnswer({ ...base, given: false, own: null })).toBe('none')
  })
})

describe('decideDuty', () => {
  const base = { given: true, untouched: false, was: PERSON, next: GROUP, held: PERSON }

  it('changes nothing when the holder is the same before and after', () => {
    expect(decideDuty({ ...base, next: PERSON })).toBe('none')
  })

  it('replaces a holder still held as before, and an untouched slot with no holder', () => {
    expect(decideDuty(base)).toBe('replaced')
    expect(decideDuty({ ...base, held: null, untouched: true })).toBe('replaced')
  })

  it('keeps a holder given by hand, or a slot left empty by hand', () => {
    expect(decideDuty({ ...base, held: GROUP })).toBe('kept')
    expect(decideDuty({ ...base, held: null, untouched: false })).toBe('kept')
  })

  it('only counts an event the list does not reach', () => {
    expect(decideDuty({ ...base, given: false, held: GROUP, next: PERSON })).toBe('kept')
    expect(decideDuty({ ...base, given: false, held: PERSON, next: PERSON })).toBe('none')
  })
})

describe('reachedEvents', () => {
  const coming = (id: number, state: ComingEvent['state']): ComingEvent => ({
    id,
    occurrenceDay: '2026-12-02',
    state,
    startDate: new Date('2026-12-02T09:00:00Z'),
    endDate: new Date('2026-12-02T10:00:00Z'),
    allDay: false,
  })
  const planned = (id: number, outcome: PlannedEvent['outcome'], day: string): PlannedEvent => ({
    ...coming(id, 'untouched'),
    outcome,
    link: 'next',
    day,
    moves: true,
  })

  it('gives the events that follow the day they stand for now, counts the others on their own day, and drops the dropped', () => {
    const events = [coming(1, 'untouched'), coming(2, 'prepared'), coming(3, 'untouched')]
    expect(
      reachedEvents(
        [planned(1, 'follows', '2026-12-07'), planned(2, 'left', '2026-12-07'), planned(3, 'dropped', '')],
        events,
      ),
    ).toEqual([
      { id: 1, oldDay: '2026-12-02', day: '2026-12-07', untouched: true, given: true },
      { id: 2, oldDay: '2026-12-02', day: '2026-12-02', untouched: false, given: false },
    ])
  })
})

describe('countValuePlan', () => {
  it('does not count as kept an event the list also changes', () => {
    const events = [{ id: 1, oldDay: '2026-12-02', day: '2026-12-02', untouched: true, given: true }]
    const plan: ValuePlan = {
      answers: [{ eventId: 1, fieldId: 1, replace: true, ownId: null, next: ANSWER }],
      duties: [
        {
          eventId: 1,
          slotId: 9,
          replace: false,
          held: { assigneeId: null, assigneeGroupId: null, assigneeText: null },
          next: null,
        },
      ],
    }
    expect(countValuePlan(plan, events)).toEqual({ changes: 1, keeps: 0 })
  })

  it('counts each event the list reaches and changes once, and each it keeps of its own', () => {
    const events = [
      { id: 1, oldDay: '2026-12-02', day: '2026-12-02', untouched: true, given: true },
      { id: 2, oldDay: '2026-12-02', day: '2026-12-02', untouched: true, given: false },
    ]
    const plan: ValuePlan = {
      answers: [
        { eventId: 1, fieldId: 1, replace: true, ownId: null, next: ANSWER },
        { eventId: 1, fieldId: 2, replace: true, ownId: null, next: ANSWER },
        { eventId: 2, fieldId: 1, replace: false, ownId: null, next: null },
      ],
      duties: [
        {
          eventId: 2,
          slotId: 9,
          replace: false,
          held: { assigneeId: null, assigneeGroupId: null, assigneeText: null },
          next: null,
        },
      ],
    }
    // Event 2 is kept, not changed: the list does not reach it.
    expect(countValuePlan(plan, events)).toEqual({ changes: 1, keeps: 1 })
  })
})
