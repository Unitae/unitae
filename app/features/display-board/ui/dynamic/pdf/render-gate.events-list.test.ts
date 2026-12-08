import { describe, expect, it, vi } from 'vitest'
import { BOARD_TYPEFACES } from '~/features/display-board/model/board-appearance'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import { type EventsListEvent, planEventsList } from '~/features/display-board/model/events-list-sheet'
import {
  expectInsideMargins,
  expectNoOverlap,
  expectPrinted,
  printedText,
  renderSheet,
  SHEET_TIMEZONE,
} from './__fixtures__/render-sheet'

// The « Liste d’évènements » in every look: a short list on one page, a long one flowing over pages, every title and
// every name printed, nothing past the margins, no text over text. Its events cover a whole-day event over several
// days, a timed one with a person, a date and a multi-line answer, and a text block with a list.

vi.setConfig({ testTimeout: 60_000 })

const KIND_NAMES = new Map([
  [10, 'Convention'],
  [20, 'Mémorial'],
])

function eventsOf(count: number): EventsListEvent[] {
  return Array.from({ length: count }, (_, index) => {
    const id = index + 1
    const startDay = Date.UTC(2027, 0, 4 + index * 2)
    if (index % 2 === 0) {
      // A whole-day convention: Friday to Sunday, in Paris.
      return {
        id,
        name: `Évènement ${id}`,
        kindId: 10,
        kindName: KIND_NAMES.get(10) ?? '',
        startDate: new Date(startDay - 3_600_000),
        endDate: new Date(startDay + 2 * 86_400_000 + 22 * 3_600_000 + 59 * 60_000),
        allDay: true,
        answers: [{ label: 'Lieu', type: 'text', value: 'Stade de la Charmille', member: null }],
      }
    }
    return {
      id,
      name: `Évènement ${id}`,
      kindId: 20,
      kindName: KIND_NAMES.get(20) ?? '',
      startDate: new Date(startDay + 18 * 3_600_000),
      endDate: new Date(startDay + 20 * 3_600_000),
      allDay: false,
      answers: [
        {
          label: 'Concerne',
          type: 'person',
          value: '',
          member: { id, firstname: 'Marie', lastname: `Dupont${id}`, anonymizedAt: null },
        },
        { label: 'Date limite', type: 'date', value: '2027-03-01', member: null },
        { label: 'Notes', type: 'longText', value: 'Premier point\nSecond point', member: null },
      ],
    }
  })
}

const CONFIG = {
  kinds: [10, 20],
  horizon: 'all' as const,
  showHours: true,
  text: 'Consignes pour tous\n\nLa salle ouvre à 18:30.\n\n- Apporter sa bible\n- Arriver tôt',
}

function planFor(events: EventsListEvent[]) {
  return planEventsList(events, CONFIG, { timeZone: SHEET_TIMEZONE, locale: 'fr' })
}

/** The names a person's answer prints, as the list reads them. */
function namesOf(events: EventsListEvent[]): string[] {
  return events.flatMap(event =>
    event.answers.flatMap(answer =>
      answer.type === 'person' && answer.member != null
        ? [`${answer.member.firstname} ${answer.member.lastname?.toUpperCase()}`]
        : [],
    ),
  )
}

describe.each(BOARD_TYPEFACES)('the events list in %s', typeface => {
  const LOOKS = [
    { name: 'grandes rubriques, date dessous', shape: 'headings', dateBlock: 'below' },
    { name: 'grandes rubriques, date à gauche', shape: 'headings', dateBlock: 'left' },
    { name: 'liste compacte', shape: 'compact', dateBlock: 'below' },
  ] as const

  describe.each(LOOKS)('as $name', ({ shape, dateBlock }) => {
    it('holds a short list on one page, every title, name and the text block printed', async () => {
      const events = eventsOf(4)
      const plan = planFor(events)

      const pages = await renderSheet(
        { type: DynamicType.EventsList, plan },
        { typeface, options: { shape, dateBlock }, accent: 'plum', layout: 'list' },
      )

      expect(pages).toHaveLength(1)
      expectPrinted(
        pages,
        events.map(event => event.name),
      )
      expectPrinted(pages, namesOf(events))
      expect(printedText(pages), 'the text block prints').toContain('Apporter sa bible')
      expectInsideMargins(pages)
      expectNoOverlap(pages)
    })

    it('flows a long list over pages, every entry printed', async () => {
      const events = eventsOf(40)
      const plan = planFor(events)

      const pages = await renderSheet(
        { type: DynamicType.EventsList, plan },
        { typeface, options: { shape, dateBlock }, accent: 'plum', layout: 'list' },
      )

      expect(pages.length).toBeGreaterThan(1)
      expectPrinted(
        pages,
        events.map(event => event.name),
      )
      expectPrinted(pages, namesOf(events))
      expectInsideMargins(pages)
      expectNoOverlap(pages)
    })
  })
})
