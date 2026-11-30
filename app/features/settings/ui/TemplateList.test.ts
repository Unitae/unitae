import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { type TemplateRow, TemplateTable } from './TemplateList'

// The event types table names each type's own responsible role (D54), or says none is assigned.

const row = (overrides: Partial<TemplateRow> = {}): TemplateRow => ({
  id: 4,
  key: 'midweek-meeting',
  name: 'Semaine',
  color: '#336699',
  weekDay: 4,
  startTime: '19:00',
  endTime: '20:45',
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
    const html = render([row({ weekDay: 1, wholeDays: true, durationDays: 7 })])
    expect(html).toContain('7 jours')
    expect(html).not.toContain('19:00')
  })
})
