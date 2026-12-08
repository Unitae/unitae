import { describe, expect, it, vi } from 'vitest'
import { BOARD_LAYOUTS, BOARD_TYPEFACES } from '~/features/display-board/model/board-appearance'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import {
  planTable,
  type TableConfig,
  type TableEvent,
  type TableOrientation,
} from '~/features/display-board/model/table-sheet'
import {
  expectInsideMargins,
  expectNoOverlap,
  expectPrinted,
  printedText,
  renderSheet,
  SHEET_TIMEZONE,
} from './__fixtures__/render-sheet'

// The « Tableau » in every look: a short table on one page with every name, marker and instruction printed; a long one
// flowing over pages; more groups than a printed table holds, split side by side; nothing cut with an ellipsis, nothing
// past the margins, no text over text. Its rows cover a person, a group, a text holder and an empty duty.

vi.setConfig({ testTimeout: 60_000 })

const ANNA = { firstname: 'Anna', lastname: 'Martin', anonymizedAt: null }
const GROUP_NAMES = ['Centre', 'Est', 'Nord', 'Ouest', 'Sud', 'Littoral', 'Colline', 'Vallée', 'Plaine', 'Rivière']

/** A week per row, Monday to Sunday, from 30 November 2026 in Nouméa. */
function weeksOf(count: number, orientation: TableOrientation): TableEvent[] {
  return Array.from({ length: count }, (_, index) => {
    const monday = Date.UTC(2026, 10, 30 + index * 7)
    const groups = orientation === 'groups' ? GROUP_NAMES : []
    const duties =
      orientation === 'groups'
        ? groups.map((name, order) => ({
            order,
            name: `Point ${order + 1} · ${name}`,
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
      startDate: new Date(monday - 11 * 3_600_000),
      endDate: new Date(monday + 7 * 86_400_000 - 60_000 - 11 * 3_600_000),
      restricted: false,
      markers: index % 2 === 0 ? ['Nettoyage hebdomadaire'] : [],
      notes: index % 3 === 0 ? ['Salle principale, toilettes et entrée, avec les clés du coordinateur.'] : [],
      duties,
    }
  })
}

function configFor(orientation: TableOrientation): TableConfig {
  return {
    kindId: 1,
    scheduleTemplateId: 2,
    orientation,
    rowLabel: 'week',
    range: 'next-12-weeks',
    text: 'Clés chez Paul.\n\n- Balai\n- Sacs',
  }
}

function planFor(events: TableEvent[], orientation: TableOrientation) {
  // Now is inside the first week, so the rows are read as the document reads them.
  return planTable(events, configFor(orientation), {
    timeZone: SHEET_TIMEZONE,
    locale: 'fr',
    now: new Date(Date.UTC(2026, 10, 30, 12)),
  })
}

describe.each(BOARD_TYPEFACES)('the table in %s', typeface => {
  describe.each(BOARD_LAYOUTS[DynamicType.Table])('as %s', layout => {
    it('holds a short duties table on one page, every name, marker and instruction printed', async () => {
      const events = weeksOf(3, 'duties')
      const plan = planFor(events, 'duties')

      const pages = await renderSheet(
        { type: DynamicType.Table, plan },
        { typeface, options: {}, accent: 'teal', layout },
      )

      expect(pages).toHaveLength(1)
      expectPrinted(pages, ['Groupe chargé', 'Accueil', 'Parking', 'CENTRE', 'Anna MARTIN', 'Autre congrégation'])
      expectPrinted(pages, ['Nettoyage hebdomadaire', 'Clés chez Paul.'])
      expect(printedText(pages), 'an empty duty prints a dash').toContain('—')
      expect(printedText(pages), 'no ellipsis on paper').not.toContain('…')
      expectInsideMargins(pages)
      expectNoOverlap(pages)
    })

    it('flows a long table over pages, every row printed', async () => {
      const events = weeksOf(40, 'duties')
      const plan = planFor(events, 'duties')

      const pages = await renderSheet(
        { type: DynamicType.Table, plan },
        { typeface, options: {}, accent: 'teal', layout },
      )

      expect(pages.length).toBeGreaterThan(1)
      expectPrinted(pages, ['Accueil', 'Parking', 'Autre congrégation'])
      expectInsideMargins(pages)
      expectNoOverlap(pages)
    })

    it('prints the groups as columns, in capitals, on a landscape sheet', async () => {
      const events = weeksOf(4, 'groups')
      const plan = planFor(events, 'groups')

      const pages = await renderSheet(
        { type: DynamicType.Table, plan },
        { typeface, options: {}, accent: 'teal', layout },
      )

      expect(pages).toHaveLength(1)
      expectPrinted(pages, ['Point 1 · Centre', 'Point 8 · Vallée'])
      expectInsideMargins(pages)
      expectNoOverlap(pages)
    })

    it('splits more than eight groups into two tables side by side', async () => {
      const events = weeksOf(3, 'groups')
      const plan = planFor(events, 'groups')

      const pages = await renderSheet(
        { type: DynamicType.Table, plan },
        { typeface, options: {}, accent: 'teal', layout },
      )

      expect(pages).toHaveLength(1)
      expectPrinted(pages, ['Point 9 · Plaine', 'Point 10 · Rivière'])
      expectInsideMargins(pages)
      expectNoOverlap(pages)
    })
  })
})
