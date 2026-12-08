import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it } from 'vitest'
import { EventsListView } from './EventsListView'
import { ProgrammeView } from './ProgrammeView'

// An event that is for some only shows on its reader's screen and never prints: ⌘P prints the screen, so what
// paper leaves out is hidden there, with any heading left over nothing.

const NOW = new Date('2026-12-07T10:00:00Z')

const render = (element: Parameters<typeof createMemoryRouter>[0][number]['element']) =>
  renderToStaticMarkup(
    createElement(RouterProvider, { router: createMemoryRouter([{ path: '/', element: element as never }]) }),
  )

const VOID = new Set(['path', 'rect', 'line', 'circle', 'polyline', 'input', 'br'])
const TAG = /<\/?([a-z0-9]+)[^>]*>/g
const OFF_PAPER = /class="[^"]*\bprint:hidden\b/

/** Whether paper holds a text the screen shows: none of the tags around it is left off paper. */
function printsText(markup: string, text: string): boolean {
  const at = markup.indexOf(text)
  if (at < 0) throw new Error(`« ${text} » is not on the screen`)
  const around: string[] = []
  for (const [tag, name] of markup.slice(0, at).matchAll(TAG)) {
    if (tag.startsWith('</')) around.pop()
    else if (!tag.endsWith('/>') && !VOID.has(name)) around.push(tag)
  }
  return !around.some(tag => OFF_PAPER.test(tag))
}

const meeting = (id: number, day: string, options: { restricted?: boolean; templateId?: number } = {}) => ({
  id,
  name: `Réunion ${id}`,
  startDate: new Date(`${day}T18:00:00Z`),
  endDate: new Date(`${day}T19:00:00Z`),
  templateId: options.templateId ?? 1,
  template: { name: `Type ${options.templateId ?? 1}` },
  restricted: options.restricted ?? false,
  eventParts: [],
  eventServiceParts: [],
})

const programme = (events: ReturnType<typeof meeting>[], groupBy: 'date' | 'template') =>
  render(
    createElement(ProgrammeView, {
      events: events as never,
      showServices: true,
      config: {
        templates: [...new Set(events.map(event => event.templateId))].map(templateId => ({
          templateId,
          parts: true,
          services: true,
        })),
        groupBy,
      } as never,
      now: NOW,
      timeZone: 'Europe/Paris',
    }),
  )

describe('a programme on paper', () => {
  it('holds the events for everyone only', () => {
    const markup = programme([meeting(1, '2026-12-08'), meeting(2, '2026-12-09', { restricted: true })], 'date')
    expect(printsText(markup, 'Réunion 1')).toBe(true)
    expect(printsText(markup, 'Réunion 2')).toBe(false)
  })

  it('holds no week left with none', () => {
    const markup = programme([meeting(1, '2026-12-08'), meeting(2, '2026-12-16', { restricted: true })], 'date')
    expect(printsText(markup, '7 décembre')).toBe(true)
    expect(printsText(markup, '14 décembre')).toBe(false)
  })

  it('holds no type left with none', () => {
    const markup = programme(
      [
        meeting(1, '2026-12-08', { templateId: 1, restricted: true }),
        meeting(2, '2026-12-09', { templateId: 1 }),
        meeting(3, '2026-12-10', { templateId: 2, restricted: true }),
      ],
      'template',
    )
    expect(printsText(markup, 'Type 1')).toBe(true)
    expect(printsText(markup, 'Type 2')).toBe(false)
  })
})

describe('an events list on paper', () => {
  const row = (id: number, restricted = false) => ({
    id,
    kindId: 1,
    heading: `Évènement ${id}`,
    month: '2026-12',
    monthLabel: 'Décembre 2026',
    date: 'mardi 8 décembre 2026',
    shortDate: 'mar. 8 déc.',
    time: null,
    values: [],
    people: [],
    restricted,
  })
  const list = (rows: ReturnType<typeof row>[], shape: 'headings' | 'compact' = 'headings') =>
    render(createElement(EventsListView, { plan: { rows, text: [] }, shape, dateBlock: 'below' }))

  it('holds the events for everyone only, the restricted ones hidden on paper', () => {
    const markup = list([row(1), row(2, true), row(3, true)])
    expect(printsText(markup, 'Évènement 1')).toBe(true)
    expect(printsText(markup, 'Évènement 2')).toBe(false)
    expect(printsText(markup, 'Évènement 3')).toBe(false)
  })

  it('holds a compact line of a restricted event off paper too', () => {
    const markup = list([row(1), row(2, true)], 'compact')
    expect(markup).toContain('print:hidden')
  })

  it('writes no count of events, on screen or on paper', () => {
    const markup = list([row(1), row(2, true)])
    expect(markup).not.toContain('print:inline')
  })
})
