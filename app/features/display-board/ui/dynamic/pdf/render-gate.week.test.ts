import { describe, expect, it, vi } from 'vitest'
import { BOARD_LAYOUTS, BOARD_TYPEFACES } from '~/features/display-board/model/board-appearance'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import { planWeekAgenda, type WeekInput, type WeekRule } from '~/features/display-board/model/week-agenda'
import {
  expectInsideMargins,
  expectNoOverlap,
  expectPrinted,
  printedText,
  renderSheet,
} from './__fixtures__/render-sheet'

// The « Agenda hebdomadaire » in every look: a week on one page, every repetition's time, place and conductor printed,
// the « Par groupe » cell and the one-time changes printed, and no reader's mark (« Votre groupe », « À pourvoir ») on
// paper, whatever the reader on screen.

vi.setConfig({ testTimeout: 60_000 })

const TODAY = '2026-12-05'
const everyone = { kind: 'everyone' as const }

function rule(over: Partial<WeekRule> & { id: number; weekDay: number }): WeekRule {
  return {
    startTime: '09:30',
    name: null,
    validFrom: '2026-11-01',
    validUntil: null,
    generatedUntil: null,
    format: null,
    fields: [{ id: 1, lines: ['Salle du Royaume'] }],
    tasks: [],
    audience: everyone,
    ...over,
  }
}

const marie = { id: 1, firstname: 'Marie', lastname: 'Dupont', anonymizedAt: null }

const RULES: WeekRule[] = [
  rule({
    id: 1,
    weekDay: 2,
    tasks: [
      { label: 'Conducteur', holder: { kind: 'person', person: marie } },
      { label: 'Lecture', holder: null },
    ],
    fields: [
      { id: 1, lines: ['Salle du Royaume'] },
      { id: 2, lines: ['Sur place'] },
    ],
  }),
  rule({ id: 2, weekDay: 3, startTime: '17:45', tasks: [{ label: 'Conducteur', holder: null }] }),
  rule({ id: 3, weekDay: 6, startTime: null, name: 'Prédication par groupe', fields: [] }),
  rule({
    id: 4,
    weekDay: 0,
    startTime: '09:30',
    audience: { kind: 'groups', groups: [{ id: 10, name: 'NORD' }] },
    fields: [{ id: 1, lines: ['Chez un proclamateur'] }],
  }),
  rule({
    id: 5,
    weekDay: 0,
    startTime: '09:30',
    audience: { kind: 'groups', groups: [{ id: 11, name: 'SUD' }] },
    fields: [{ id: 1, lines: ['Chez un proclamateur'] }],
  }),
]

function planFor(rules: WeekRule[]) {
  const input: WeekInput = {
    kindName: 'Réunion pour la prédication',
    today: TODAY,
    horizon: 8,
    rules,
    occurrences: [{ ruleId: 1, occurrenceDay: '2026-12-08' }],
    facts: [],
    viewer: { screen: false, groupId: null, canAct: false },
  }
  return planWeekAgenda(input)
}

describe.each(BOARD_TYPEFACES)('the weekly agenda in %s', typeface => {
  describe.each(BOARD_LAYOUTS[DynamicType.Week])('as %s', layout => {
    it('prints the week on one page: places, conductors, the group cell and the text block', async () => {
      const plan = planFor(RULES)

      const pages = await renderSheet(
        { type: DynamicType.Week, plan, today: TODAY, text: 'Visioconférence : lien publié.' },
        { typeface, options: {}, accent: 'teal', layout },
      )

      expect(pages).toHaveLength(1)
      expectPrinted(pages, ['Salle du Royaume', 'Chez un proclamateur', 'Marie D.', 'Prédication par groupe'])
      expect(printedText(pages), 'the group cell prints').toContain('Par groupe')
      expect(printedText(pages), 'the text block prints').toContain('Visioconférence : lien publié.')
      expect(printedText(pages), 'no open slot is named on paper').not.toContain('À pourvoir')
      expect(printedText(pages), 'no reader mark is printed').not.toContain('Votre groupe')
      expectInsideMargins(pages)
      expectNoOverlap(pages)
    })
  })
})
