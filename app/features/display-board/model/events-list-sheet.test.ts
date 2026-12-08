import { describe, expect, it } from 'vitest'
import { type EventsListEvent, eventsListWindow, planEventsList, textBlockOf } from './events-list-sheet'

// The events list reads the congregation's clock: Nouméa is UTC+11 all year, so a local midnight is 13:00 UTC the day
// before. Dates below are written as the local instant they name.
const TZ = 'Pacific/Noumea'
const LOCALE = 'fr'

function event(
  overrides: Partial<EventsListEvent> & Pick<EventsListEvent, 'id' | 'kindId' | 'startDate'>,
): EventsListEvent {
  return {
    name: `Évènement ${overrides.id}`,
    kindName: 'Kind',
    endDate: new Date(overrides.startDate.getTime() + 2 * 3_600_000),
    allDay: false,
    answers: [],
    ...overrides,
  }
}

describe('planEventsList', () => {
  it('groups by kind in the order the document chooses them, sorted by date within a kind', () => {
    const plan = planEventsList(
      [
        event({ id: 1, kindId: 20, kindName: 'Mémorial', startDate: new Date('2027-04-01T06:00:00Z') }),
        event({ id: 2, kindId: 10, kindName: 'Convention', startDate: new Date('2027-08-01T06:00:00Z') }),
        event({ id: 3, kindId: 10, kindName: 'Convention', startDate: new Date('2027-06-01T06:00:00Z') }),
      ],
      { kinds: [10, 20, 30], horizon: 'all', showHours: true, text: '' },
      { timeZone: TZ, locale: LOCALE },
    )

    expect(plan.groups.map(group => [group.kindId, group.name])).toEqual([
      [10, 'Convention'],
      [20, 'Mémorial'],
    ])
    expect(plan.groups[0]?.entries.map(entry => entry.id)).toEqual([3, 2])
  })

  it('marks an event that is for some only, which never prints, and no other', () => {
    const plan = planEventsList(
      [
        event({ id: 1, kindId: 10, startDate: new Date('2027-06-01T06:00:00Z'), restricted: true }),
        event({ id: 2, kindId: 10, startDate: new Date('2027-06-08T06:00:00Z'), restricted: false }),
      ],
      { kinds: [10], horizon: 'all', showHours: true, text: '' },
      { timeZone: TZ, locale: LOCALE },
    )

    expect(plan.groups[0]?.entries.map(entry => entry.restricted)).toEqual([true, undefined])
    expect(plan.groups[0]?.entries[1]).not.toHaveProperty('restricted')
  })

  it('names an event only when its name is not its kind’s: under the kind’s heading it would only repeat it', () => {
    const plan = planEventsList(
      [
        event({
          id: 1,
          kindId: 10,
          kindName: 'Réunion de semaine',
          name: 'Réunion de semaine',
          startDate: new Date('2027-01-07T08:00:00Z'),
        }),
        event({
          id: 2,
          kindId: 10,
          kindName: 'Réunion de semaine',
          name: ' Réunion de semaine ',
          startDate: new Date('2027-01-14T08:00:00Z'),
        }),
        event({
          id: 3,
          kindId: 10,
          kindName: 'Réunion de semaine',
          name: '',
          startDate: new Date('2027-01-21T08:00:00Z'),
        }),
        event({
          id: 4,
          kindId: 10,
          kindName: 'Réunion de semaine',
          name: 'Visite du responsable de circonscription',
          startDate: new Date('2027-01-28T08:00:00Z'),
        }),
      ],
      { kinds: [10], horizon: 12, showHours: true, text: '' },
      { timeZone: TZ, locale: LOCALE },
    )
    expect(plan.groups[0]?.entries.map(entry => entry.title)).toEqual([
      null,
      null,
      null,
      'Visite du responsable de circonscription',
    ])
  })

  it('leaves out a chosen kind with no event to show', () => {
    const plan = planEventsList(
      [],
      { kinds: [10], horizon: 'all', showHours: true, text: '' },
      { timeZone: TZ, locale: LOCALE },
    )
    expect(plan.groups).toEqual([])
  })

  it('prints a timed event as its day, then its hours in the congregation’s zone', () => {
    const plan = planEventsList(
      [
        event({
          id: 1,
          kindId: 10,
          startDate: new Date('2026-12-05T08:00:00Z'), // 19:00 in Nouméa
          endDate: new Date('2026-12-05T10:00:00Z'), // 21:00
        }),
      ],
      { kinds: [10], horizon: 'all', showHours: true, text: '' },
      { timeZone: TZ, locale: LOCALE },
    )

    const [entry] = plan.groups[0]?.entries ?? []
    expect(entry?.when).toHaveLength(2)
    expect(entry?.when[0]).toContain('5 décembre 2026')
    expect(entry?.when[1]).toContain('19:00')
    expect(entry?.when[1]).toContain('21:00')
  })

  it('prints a timed event as its day alone when the document hides the hours', () => {
    const plan = planEventsList(
      [event({ id: 1, kindId: 10, startDate: new Date('2026-12-05T08:00:00Z') })],
      { kinds: [10], horizon: 'all', showHours: false, text: '' },
      { timeZone: TZ, locale: LOCALE },
    )
    const [entry] = plan.groups[0]?.entries ?? []
    expect(entry?.when).toHaveLength(1)
    expect(entry?.when[0]).toContain('5 décembre 2026')
    expect(entry?.when[0]).not.toContain('19:00')
  })

  it('prints a whole-day event as one range of days and no hours', () => {
    const plan = planEventsList(
      [
        event({
          id: 1,
          kindId: 10,
          allDay: true,
          startDate: new Date('2026-12-06T13:00:00Z'), // 00:00 on 7 December in Nouméa
          endDate: new Date('2026-12-13T12:59:00Z'), // 23:59 on 13 December
        }),
      ],
      { kinds: [10], horizon: 'all', showHours: true, text: '' },
      { timeZone: TZ, locale: LOCALE },
    )

    const [entry] = plan.groups[0]?.entries ?? []
    expect(entry?.when).toHaveLength(1)
    expect(entry?.when[0]).toContain('7 décembre 2026')
    expect(entry?.when[0]).toContain('13 décembre 2026')
  })

  it('shows each displayed answer under its question, a date in words and a person by name', () => {
    const plan = planEventsList(
      [
        event({
          id: 1,
          kindId: 10,
          startDate: new Date('2026-12-04T22:00:00Z'),
          answers: [
            { label: 'Lieu', type: 'text', value: 'Salle du Royaume', member: null },
            { label: 'Date limite', type: 'date', value: '2026-12-20', member: null },
            {
              label: 'Concerne',
              type: 'person',
              value: '',
              member: { id: 7, firstname: 'Marie', lastname: 'Dupont', anonymizedAt: null },
            },
            { label: 'Vide', type: 'text', value: '   ', member: null },
          ],
        }),
      ],
      { kinds: [10], horizon: 'all', showHours: true, text: '' },
      { timeZone: TZ, locale: LOCALE },
    )

    const fields = plan.groups[0]?.entries[0]?.fields ?? []
    expect(fields).toEqual([
      { label: 'Lieu', lines: ['Salle du Royaume'], person: false },
      { label: 'Date limite', lines: ['dimanche 20 décembre 2026'], person: false },
      { label: 'Concerne', lines: ['Marie DUPONT'], person: true },
    ])
  })

  it('prints an anonymized person as the board does, and a multi-line answer one line at a time', () => {
    const plan = planEventsList(
      [
        event({
          id: 1,
          kindId: 10,
          startDate: new Date('2026-12-04T22:00:00Z'),
          answers: [
            {
              label: 'Concerne',
              type: 'person',
              value: '',
              member: { id: 7, firstname: 'A', lastname: 'B', anonymizedAt: new Date() },
            },
            { label: 'Notes', type: 'longText', value: 'Premier\n\n  Second  \n', member: null },
          ],
        }),
      ],
      { kinds: [10], horizon: 'all', showHours: true, text: '' },
      { timeZone: TZ, locale: LOCALE },
    )

    const [anonymized, notes] = plan.groups[0]?.entries[0]?.fields ?? []
    expect(anonymized?.lines).toHaveLength(1)
    expect(anonymized?.lines[0]).not.toContain('B')
    expect(notes?.lines).toEqual(['Premier', 'Second'])
  })

  it('puts the text block, paragraphs and list items, after the groups', () => {
    const plan = planEventsList(
      [],
      { kinds: [10], horizon: 'all', showHours: true, text: 'Legende\n\n- Un\n- Deux' },
      { timeZone: TZ, locale: LOCALE },
    )
    expect(plan.text).toEqual([
      { id: 0, kind: 'paragraph', text: 'Legende' },
      { id: 1, kind: 'list', items: ['Un', 'Deux'] },
    ])
  })
})

describe('textBlockOf', () => {
  it('reads paragraphs on blank lines and « - », « • » or « * » lines as one list, and drops empty ones', () => {
    expect(textBlockOf('  Intro  \nsuite\n\n• Point\n* Autre\n-  \n\nFin')).toEqual([
      { id: 0, kind: 'paragraph', text: 'Intro\nsuite' },
      { id: 1, kind: 'list', items: ['Point', 'Autre'] },
      { id: 2, kind: 'paragraph', text: 'Fin' },
    ])
  })

  it('keeps a paragraph’s line breaks, as the text was written', () => {
    expect(textBlockOf('Zoom\nID : 123 456 7890\nCode : 4321')).toEqual([
      { id: 0, kind: 'paragraph', text: 'Zoom\nID : 123 456 7890\nCode : 4321' },
    ])
  })

  it('reads nothing from an empty text', () => {
    expect(textBlockOf('   \n\n ')).toEqual([])
  })
})

describe('eventsListWindow', () => {
  // Monday 30 November 2026, 12:00 in Nouméa.
  const NOW = new Date('2026-11-30T01:00:00Z')

  it('starts at the beginning of the local day and runs to the horizon in months, exclusive', () => {
    const window = eventsListWindow(NOW, TZ, 3)
    expect(window.start).toEqual(new Date('2026-11-29T13:00:00Z')) // 2026-11-30 00:00 in Nouméa
    expect(window.end).toEqual(new Date('2027-02-27T13:00:00Z')) // 2027-02-28 00:00: the day clamped to February's end
  })

  it('has no end for every event created', () => {
    expect(eventsListWindow(NOW, TZ, 'all').end).toBeNull()
  })

  it('moves a year on for twelve months', () => {
    expect(eventsListWindow(NOW, TZ, 12).end).toEqual(new Date('2027-11-29T13:00:00Z')) // 2027-11-30 00:00
  })
})
