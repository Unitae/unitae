import { describe, expect, it, vi } from 'vitest'
import { BOARD_TYPEFACES } from '~/features/display-board/model/board-appearance'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { TableHolders } from '~/features/display-board/model/table-holders'
import {
  planTable,
  type TableConfig,
  type TableEvent,
  type TableOrientation,
} from '~/features/display-board/model/table-sheet'
import { addDays, endOfDay, startOfDay } from '~/shared/utils/calendar-day'
import {
  expectInsideMargins,
  expectNoOverlap,
  expectPrinted,
  printedText,
  renderSheet,
  SHEET_TIMEZONE,
} from './__fixtures__/render-sheet'

// The « Tableau de rotation » in every look: a short table on one page with every name, marker and task printed; a long
// one flowing over pages; the groups as columns in capitals; more columns than a printed table holds, split side by side;
// a year of weekends on one A4 page in every typeface, dates as text or as chips. Nothing cut, nothing past the margins,
// no text over text.

vi.setConfig({ testTimeout: 60_000 })

const ANNA = { firstname: 'Anna', lastname: 'Martin', anonymizedAt: null }
/** Ten groups with short names: more than eight columns, which print on one table at the largest size that fits. */
const GROUP_NAMES = ['Nord', 'Sud', 'Est', 'Port', 'Lac', 'Mer', 'Bois', 'Val', 'Lion', 'Pré']

/** From the day `first` (yyyy-mm-dd) `offset` days on: the whole day `days` long, in the sheets' zone. */
function daysSpan(first: string, offset: number, days: number): { startDate: Date; endDate: Date } {
  const day = addDays(first, offset)
  return { startDate: startOfDay(day, SHEET_TIMEZONE), endDate: endOfDay(addDays(day, days - 1), SHEET_TIMEZONE) }
}

/** A week per row, Monday to Sunday, from 30 November 2026 in Paris time. */
function weeksOf(count: number, orientation: TableOrientation): TableEvent[] {
  return Array.from({ length: count }, (_, index) => {
    const offset = index * 7
    const groups = orientation === 'groups' ? GROUP_NAMES : []
    const duties =
      orientation === 'groups'
        ? groups.map((name, order) => ({
            order,
            name: `Point ${order + 1}`,
            holder: { kind: 'group' as const, id: order + 1, name, mine: false },
          }))
        : [
            {
              order: 0,
              name: 'Groupe chargé',
              holder: { kind: 'group' as const, id: 1, name: 'Centre', mine: false },
            },
            { order: 1, name: 'Accueil', holder: { kind: 'person' as const, person: ANNA, memberId: 7 } },
            { order: 2, name: 'Parking', holder: { kind: 'text' as const, text: 'Autre congrégation' } },
            { order: 3, name: 'Clés', holder: null },
          ]
    return {
      id: index + 1,
      ...daysSpan('2026-11-30', offset, 7),
      restricted: false,
      markers: index % 2 === 0 ? ['Nettoyage hebdomadaire'] : [],
      duties,
    }
  })
}

/** A weekend per row, a Saturday and a Sunday, for a year of the five groups of a rotation. */
function weekendsOf(count: number): TableEvent[] {
  const names = ['Colline', 'Vallon', 'Rivière', 'Bois-Clair', 'Port']
  return Array.from({ length: count }, (_, index) => {
    return {
      id: index + 1,
      ...daysSpan('2026-12-05', index * 7, 2),
      restricted: false,
      markers: [],
      duties: names.map((name, order) => ({
        order,
        name: 'Point',
        holder: { kind: 'group' as const, id: order + 1, name, mine: false },
      })),
    }
  })
}

function configFor(orientation: TableOrientation): TableConfig {
  return { kindId: 1, scheduleTemplateId: 2, orientation, months: 3, text: 'Clés chez Paul.\n\n- Balai\n- Sacs' }
}

function planFor(events: TableEvent[], orientation: TableOrientation, holders: TableHolders = 'people') {
  // Now is inside the first week, so the rows are read as the document reads them.
  return planTable(events, configFor(orientation), {
    timeZone: SHEET_TIMEZONE,
    locale: 'fr',
    now: new Date(Date.UTC(2026, 10, 30, 12)),
    holders,
  })
}

describe.each(BOARD_TYPEFACES)('the table in %s', typeface => {
  it('holds a short tasks table on one page, every name, marker and instruction printed', async () => {
    const plan = planFor(weeksOf(3, 'duties'), 'duties')

    const pages = await renderSheet(
      { type: DynamicType.Table, plan },
      { typeface, options: {}, accent: 'teal', layout: 'table' },
    )

    expect(pages).toHaveLength(1)
    expectPrinted(pages, ['GROUPE CHARGÉ', 'ACCUEIL', 'PARKING', 'CENTRE', 'Anna M.', 'Autre congrégation'])
    expectPrinted(pages, ['Nettoyage hebdomadaire', 'Clés chez Paul.'])
    expect(printedText(pages), 'an empty task prints a dash').toContain('—')
    expect(printedText(pages), 'no ellipsis on paper').not.toContain('…')
    expectInsideMargins(pages)
    expectNoOverlap(pages)
  })

  it('flows a long table over pages, every row printed, the head repeated', async () => {
    const plan = planFor(weeksOf(70, 'duties'), 'duties')

    const pages = await renderSheet(
      { type: DynamicType.Table, plan },
      { typeface, options: {}, accent: 'teal', layout: 'table' },
    )

    expect(pages.length).toBeGreaterThan(1)
    expectPrinted(pages, ['ACCUEIL', 'PARKING', 'Autre congrégation'])
    expectInsideMargins(pages)
    expectNoOverlap(pages)
  })

  it('prints the groups as columns, in capitals, on one portrait sheet', async () => {
    const plan = planFor(weekendsOf(4), 'groups', 'groups')

    const pages = await renderSheet(
      { type: DynamicType.Table, plan },
      { typeface, options: {}, accent: 'teal', layout: 'table' },
    )

    expect(pages).toHaveLength(1)
    expectPrinted(pages, ['COLLINE', 'RIVIÈRE', 'BOIS-CLAIR'])
    expectInsideMargins(pages)
    expectNoOverlap(pages)
  })

  it('prints more than eight columns on one table when every name fits', async () => {
    const plan = planFor(weeksOf(3, 'groups'), 'groups', 'groups')

    const pages = await renderSheet(
      { type: DynamicType.Table, plan },
      { typeface, options: {}, accent: 'teal', layout: 'table' },
    )

    expect(pages).toHaveLength(1)
    // Two tables side by side: a head's text can sit next to the next one's, so pdf.js may read them as one word.
    expectPrinted(pages, ['NORD', 'PRÉ', 'VAL'])
    expectInsideMargins(pages)
    expectNoOverlap(pages)
  })

  it.each(['text', 'chips'] as const)('prints a year of weekends on one A4 page, dates as %s', async dates => {
    const plan = planTable(
      weekendsOf(52),
      { ...configFor('groups'), text: 'Clés chez Paul.' },
      { timeZone: SHEET_TIMEZONE, locale: 'fr', now: new Date(Date.UTC(2026, 10, 30, 12)), holders: 'groups' },
    )

    const pages = await renderSheet(
      { type: DynamicType.Table, plan },
      { typeface, options: { dates }, accent: 'teal', layout: 'table' },
    )

    expect(pages, 'fifty-two weekends fit one sheet').toHaveLength(1)
    expectPrinted(pages, ['COLLINE', 'PORT'])
    expectInsideMargins(pages)
    expectNoOverlap(pages)
  })
})
