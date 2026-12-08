import { describe, expect, it } from 'vitest'
import { type EventsListEvent, eventsListWindow, planEventsList, textBlockOf } from './events-list-sheet'

// The events list reads the congregation's clock: Nouméa is UTC+11 all year, so a local midnight is 13:00 UTC the day
// before. Dates below are written as the local instant they name.
const TZ = 'Pacific/Noumea'
const LOCALE = 'fr'
const ALL = { kinds: [10, 20], horizon: 'all' as const, showHours: true, text: '' }

function event(
  overrides: Partial<EventsListEvent> & Pick<EventsListEvent, 'id' | 'kindId' | 'startDate'>,
): EventsListEvent {
  return {
    name: '',
    kindName: 'Kind',
    endDate: new Date(overrides.startDate.getTime() + 2 * 3_600_000),
    allDay: false,
    answers: [],
    ...overrides,
  }
}

function plan(events: EventsListEvent[], config = ALL) {
  return planEventsList(events, config, { timeZone: TZ, locale: LOCALE })
}

describe('planEventsList', () => {
  it('orders every chosen type’s events by date together, not grouped by type', () => {
    const { rows } = plan([
      event({ id: 1, kindId: 20, kindName: 'Mémorial', startDate: new Date('2027-04-01T06:00:00Z') }),
      event({ id: 2, kindId: 10, kindName: 'Convention', startDate: new Date('2027-08-01T06:00:00Z') }),
      event({ id: 3, kindId: 10, kindName: 'Convention', startDate: new Date('2027-03-01T06:00:00Z') }),
    ])
    expect(rows.map(row => row.id)).toEqual([3, 1, 2])
  })

  it('leaves out an event of a type that is not chosen', () => {
    const { rows } = plan([event({ id: 1, kindId: 30, startDate: new Date('2027-04-01T06:00:00Z') })], {
      ...ALL,
      kinds: [10],
    })
    expect(rows).toEqual([])
  })

  it('heads an event by its own name, and by its type’s name when it has none or repeats it', () => {
    const { rows } = plan([
      event({ id: 1, kindId: 10, kindName: 'Réunion', name: 'Réunion', startDate: new Date('2027-01-07T08:00:00Z') }),
      event({ id: 2, kindId: 10, kindName: 'Réunion', name: ' ', startDate: new Date('2027-01-14T08:00:00Z') }),
      event({ id: 3, kindId: 10, kindName: 'Réunion', name: 'Visite', startDate: new Date('2027-01-21T08:00:00Z') }),
    ])
    expect(rows.map(row => row.heading)).toEqual(['Réunion', 'Réunion', 'Visite'])
  })

  it('reads the values a type shows without their labels, a date in words and a person by name', () => {
    const { rows } = plan([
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
          { label: 'Notes', type: 'longText', value: 'Premier\n\n  Second  \n', member: null },
        ],
      }),
    ])
    expect(rows[0]?.values).toEqual([
      'Salle du Royaume',
      'dimanche 20 décembre 2026',
      'Marie DUPONT',
      'Premier',
      'Second',
    ])
  })

  it('prints a timed event as its day then its hours, and its day alone when the hours are hidden', () => {
    const start = new Date('2026-12-05T08:00:00Z') // 19:00 in Nouméa
    const shown = plan([event({ id: 1, kindId: 10, startDate: start, endDate: new Date('2026-12-05T10:00:00Z') })])
    expect(shown.rows[0]?.date).toContain('5 décembre 2026')
    expect(shown.rows[0]?.date).toContain('19:00')
    expect(shown.rows[0]?.time).toContain('19:00')

    const hidden = plan([event({ id: 1, kindId: 10, startDate: start })], { ...ALL, showHours: false })
    expect(hidden.rows[0]?.date).toContain('5 décembre 2026')
    expect(hidden.rows[0]?.date).not.toContain('19:00')
    expect(hidden.rows[0]?.time).toBeNull()
  })

  it('reads a whole-day event as one range of days, with no hour', () => {
    const { rows } = plan([
      event({
        id: 1,
        kindId: 10,
        allDay: true,
        startDate: new Date('2026-12-06T13:00:00Z'), // 7 December in Nouméa
        endDate: new Date('2026-12-13T12:59:00Z'), // 13 December
      }),
    ])
    expect(rows[0]?.date).toContain('7 décembre 2026')
    expect(rows[0]?.date).toContain('13 décembre 2026')
    expect(rows[0]?.time).toBeNull()
    expect(rows[0]?.shortDate).toContain('–')
  })

  it('gives each row its month, capitalised, and a short date for a compact line', () => {
    const { rows } = plan([event({ id: 1, kindId: 10, startDate: new Date('2026-12-07T08:00:00Z') })])
    expect(rows[0]?.month).toBe('2026-12')
    expect(rows[0]?.monthLabel).toBe('Décembre 2026')
    expect(rows[0]?.shortDate).toBe('lun. 7 déc.')
  })

  it('keeps an event that is for some only, and marks it', () => {
    const { rows } = plan([
      event({ id: 1, kindId: 10, startDate: new Date('2027-06-01T06:00:00Z'), restricted: true }),
      event({ id: 2, kindId: 10, startDate: new Date('2027-06-08T06:00:00Z') }),
    ])
    expect(rows.map(row => row.restricted)).toEqual([true, false])
  })

  it('puts the text block, paragraphs and list items, in the plan', () => {
    const { text } = plan([], { ...ALL, text: 'Legende\n\n- Un\n- Deux' })
    expect(text).toEqual([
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
