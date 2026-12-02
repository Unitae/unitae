import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { kindHabit } from '~/features/events'
import { type TemplateRow, TemplateTable } from './TemplateList'

// The event types table names each type's own responsible role (D54), or says none is assigned.

const rule = (id: number, weekDay: number) => ({
  id,
  weekDay,
  startTime: '19:00',
  endTime: '20:45',
  validFrom: '2026-09-01',
  validUntil: null,
})
/** A kind repeated on Thursdays, then on the days after it. */
const habit = (count: number) =>
  kindHabit(
    Array.from({ length: count }, (_, index) => rule(index + 1, (4 + index) % 7)),
    '2026-12-02',
  )

const row = (overrides: Partial<TemplateRow> = {}): TemplateRow => ({
  id: 4,
  key: 'midweek-meeting',
  name: 'Semaine',
  color: '#336699',
  habit: habit(1),
  wholeDays: false,
  durationDays: 1,
  parts: 9,
  services: 4,
  responsible: null,
  ...overrides,
})

const render = (rows: TemplateRow[]) =>
  renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(TemplateTable, { rows, selectedId: null, compact: false })),
  )

describe('TemplateTable', () => {
  it('names the type’s own responsible under a singular head', () => {
    const html = render([row({ responsible: { id: 3, key: 'custom-coordinateur', name: 'Coordinateur' } })])
    expect(html).toContain('>Responsable<')
    expect(html).toContain('Coordinateur')
    expect(html).not.toContain('Aucun responsable désigné')
  })

  it('says no one is assigned when the type has no responsible', () => {
    const html = render([row()])
    expect(html).toContain('Aucun responsable désigné')
    expect(html).not.toContain('gestionnaires')
  })
})

// A type made of whole days has no hours (D14): « Quand » says its day and its number of days.
describe('the types table, for a type made of whole days', () => {
  it('shows its day and number of days, never hours', () => {
    const html = render([row({ wholeDays: true, durationDays: 7 })])
    expect(html).toContain('7 jours')
    expect(html).not.toContain('19:00')
  })
})

// When a type takes place is its repetitions' to say (D77).
describe('« Quand » in the types table', () => {
  it('says the day and hours of one repetition, how many there are, or that it does not come back', () => {
    expect(render([row()])).toContain('Jeudi · 19:00 – 20:45')
    expect(render([row({ habit: habit(8) })])).toContain('8 récurrences')
    expect(render([row({ habit: habit(0) })])).toContain('Ponctuel')
  })
})
