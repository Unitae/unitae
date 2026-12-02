import { describe, expect, it } from 'vitest'
import { dayInSameWeek, isAwaitingProgramme, programmeAwaits } from './empty-meetings'

describe('dayInSameWeek', () => {
  // Weeks run Monday to Sunday: a weekend meeting moved from Saturday to Sunday stays in its week.
  it('moves Saturday to the Sunday after it, never the one before', () => {
    expect(dayInSameWeek('2026-11-21', 0)).toBe('2026-11-22')
  })

  it('moves Sunday to the Saturday before it', () => {
    expect(dayInSameWeek('2026-11-22', 6)).toBe('2026-11-21')
  })

  it('moves Tuesday to the Thursday of the same week, and keeps a day already right', () => {
    expect(dayInSameWeek('2026-11-17', 4)).toBe('2026-11-19')
    expect(dayInSameWeek('2026-11-19', 4)).toBe('2026-11-19')
  })

  it('moves Thursday back to the Monday of its week', () => {
    expect(dayInSameWeek('2026-11-19', 1)).toBe('2026-11-16')
  })
})

describe('isAwaitingProgramme', () => {
  const midweek = { key: 'midweek-meeting', parts: 12, services: 4 }

  it('is a meeting of a template with a programme to give, with neither parts nor services yet', () => {
    expect(isAwaitingProgramme({ parts: 0, services: 0, template: midweek })).toBe(true)
    // A template the congregation made itself has no key; services alone are a programme to give.
    expect(isAwaitingProgramme({ parts: 0, services: 0, template: { key: null, parts: 0, services: 2 } })).toBe(true)
  })

  it('is not a meeting with a part or a service', () => {
    expect(isAwaitingProgramme({ parts: 1, services: 0, template: midweek })).toBe(false)
    expect(isAwaitingProgramme({ parts: 0, services: 2, template: midweek })).toBe(false)
  })

  // A template that only puts an event on the calendar has nothing to wait for: its events are published as they are.
  it('is not an event of a template with neither parts nor services', () => {
    expect(isAwaitingProgramme({ parts: 0, services: 0, template: { key: null, parts: 0, services: 0 } })).toBe(false)
  })

  // « Autre évènement » has no programme to wait for: empty, it is still an event that can be published.
  it('is never another event', () => {
    expect(isAwaitingProgramme({ parts: 0, services: 0, template: { ...midweek, key: 'freeform' } })).toBe(false)
  })

  it('is not an event without a template', () => {
    expect(isAwaitingProgramme({ parts: 0, services: 0, template: null })).toBe(false)
  })
})

describe('programmeAwaits', () => {
  const midweek = {
    key: 'midweek-meeting',
    scheduleTemplates: [{ scheduleTemplate: { _count: { parts: 12, serviceParts: 4 } } }],
  }
  it('says a programme without parts awaits its own while its template has parts to give', () => {
    expect(programmeAwaits({ kind: 'programme', items: 0, fromTemplate: true }, midweek)).toBe(true)
    expect(programmeAwaits({ kind: 'programme', items: 3, fromTemplate: true }, midweek)).toBe(false)
  })

  it('never says so of duties, nor of a programme whose template gives duties alone or nothing', () => {
    expect(programmeAwaits({ kind: 'duty', items: 0, fromTemplate: true }, midweek)).toBe(false)
    expect(
      programmeAwaits(
        { kind: 'programme', items: 0, fromTemplate: true },
        { key: 'x', scheduleTemplates: [{ scheduleTemplate: { _count: { parts: 0, serviceParts: 4 } } }] },
      ),
    ).toBe(false)
    expect(programmeAwaits({ kind: 'programme', items: 0, fromTemplate: true }, null)).toBe(false)
    // Added empty by hand: nothing of the template's to wait for.
    expect(programmeAwaits({ kind: 'programme', items: 0, fromTemplate: false }, midweek)).toBe(false)
  })
})
