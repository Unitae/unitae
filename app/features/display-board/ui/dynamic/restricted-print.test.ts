import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it } from 'vitest'
import { EventsListView } from './EventsListView'
import { ProgrammeView } from './ProgrammeView'

// An event that is for some only shows on its reader's screen and never prints (D80): ⌘P prints the screen, so what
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
  const entry = (id: number, restricted = false) => ({
    id,
    title: `Évènement ${id}`,
    when: ['mardi 8 décembre 2026'],
    fields: [],
    ...(restricted ? { restricted: true as const } : {}),
  })
  const list = (groups: { kindId: number; name: string; entries: ReturnType<typeof entry>[] }[]) =>
    render(createElement(EventsListView, { plan: { groups, text: [] } }))

  it('holds the events for everyone only, and counts those', () => {
    const markup = list([{ kindId: 1, name: 'Prédication', entries: [entry(1), entry(2, true), entry(3, true)] }])
    expect(printsText(markup, 'Évènement 1')).toBe(true)
    expect(printsText(markup, 'Évènement 2')).toBe(false)
    expect(markup).toContain('<span class="print:hidden">3</span><span class="hidden print:inline">1</span>')
  })

  it('holds no kind left with none', () => {
    const markup = list([
      { kindId: 1, name: 'Prédication', entries: [entry(1, true)] },
      { kindId: 2, name: 'Assemblée', entries: [entry(2)] },
    ])
    expect(printsText(markup, 'Prédication')).toBe(false)
    expect(printsText(markup, 'Assemblée')).toBe(true)
  })

  it('writes one count when all of them print', () => {
    const markup = list([{ kindId: 2, name: 'Assemblée', entries: [entry(2)] }])
    expect(markup).not.toContain('print:inline')
  })
})
