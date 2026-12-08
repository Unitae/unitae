import { describe, expect, it } from 'vitest'
import { runsWidth, type TextMeasurer } from '~/features/display-board/model/sheet-text'
import {
  fitTableSheet,
  headText,
  TABLE_LINE_HEIGHT,
  TABLE_ROW_SLACK,
  TABLE_TEXT_SAFETY,
  tableSegments,
  textRoomIn,
} from '~/features/display-board/model/table-fit'
import { planTable, type TableEvent, type TablePlan, type TableRow } from '~/features/display-board/model/table-sheet'

// A fixed-width stand-in: every character is half the size of its text, as far as the lines go.
const MEASURER: TextMeasurer = { width: text => text.length * 0.5, baseline: 0.8 }

const GROUPS = ['Est', 'Nord', 'Ouest', 'Sud', 'Centre']

/** A weekend per row, from 5 December 2026 in Nouméa, one group per column. */
function weekends(count: number): TableEvent[] {
  return Array.from({ length: count }, (_, index) => {
    const saturday = new Date(Date.UTC(2026, 11, 5 + index * 7))
    const sunday = new Date(saturday.getTime() + 86_400_000)
    return {
      id: index + 1,
      startDate: new Date(saturday.getTime() - 11 * 3_600_000),
      endDate: new Date(sunday.getTime() + 86_340_000 - 11 * 3_600_000),
      restricted: false,
      markers: [],
      duties: GROUPS.map((name, order) => ({
        order,
        name: `Point ${order + 1}`,
        holder: { kind: 'group' as const, id: order + 1, name, mine: false },
      })),
    }
  })
}

function planOf(count: number): TablePlan {
  return planTable(
    weekends(count),
    { kindId: 1, scheduleTemplateId: 2, orientation: 'groups', months: 12, text: '' },
    {
      timeZone: 'Pacific/Noumea',
      locale: 'fr',
      now: new Date('2026-12-01T22:00:00Z'),
      holders: 'groups',
    },
  )
}

describe('fitTableSheet', () => {
  it('takes the largest size, 12pt, for a short table on one page', () => {
    expect(fitTableSheet(planOf(3), MEASURER).size).toBe(12)
  })

  it('takes a smaller size for a year of weekends than for a short table', () => {
    expect(fitTableSheet(planOf(52), MEASURER).size).toBeLessThan(fitTableSheet(planOf(3), MEASURER).size)
  })

  it('never picks a size below 9pt, even for a table that cannot fit a page', () => {
    const { size } = fitTableSheet(planOf(200), MEASURER)
    expect(size).toBeGreaterThanOrEqual(9)
  })
})

describe('fitTableSheet orientation', () => {
  it('stays on a portrait sheet for a table of short names', () => {
    expect(fitTableSheet(planOf(3), MEASURER).orientation).toBe('portrait')
  })

  it('turns landscape only when a name fits no portrait column at any size', () => {
    const names = [
      'Accueil (porte)',
      'Accueil (auditorium)',
      'Accueil (zoom)',
      'Estrade',
      'Perchiste (gauche)',
      'Perchiste (droite)',
      'Sono (audio)',
      'Sono (vidéo)',
      'Régie',
    ]
    const events = weekends(2).map(event => ({
      ...event,
      duties: names.map((name, order) => ({ order, name, holder: { kind: 'text' as const, text: 'Paul' } })),
    }))
    const plan = planTable(
      events,
      { kindId: 1, scheduleTemplateId: 2, orientation: 'duties', months: 3, text: '' },
      {
        timeZone: 'Pacific/Noumea',
        locale: 'fr',
        now: new Date('2026-12-01T22:00:00Z'),
        holders: 'people',
      },
    )
    expect(fitTableSheet(plan, MEASURER).orientation).toBe('landscape')
  })
})

describe('tableSegments', () => {
  it('keeps up to eight columns in one table, then splits them in two side by side', () => {
    expect(tableSegments(8)).toEqual([[0, 1, 2, 3, 4, 5, 6, 7]])
    expect(tableSegments(9).map(segment => segment.length)).toEqual([5, 4])
  })
})

describe('headText', () => {
  it('writes the head in capitals, sanitised', () => {
    expect(headText('Week-end')).toBe('WEEK-END')
    expect(headText('Halle du marché')).toBe('HALLE DU MARCHÉ')
  })
})

describe('fitTableSheet row heights', () => {
  // The widest period is measured inside its column's room, and that room keeps TABLE_TEXT_SAFETY to spare: a period
  // that exactly fills its room wraps on paper's rounding, and its row then prints two lines tall for one line of text.
  it('keeps the safety room to spare for the widest period of the first column', () => {
    const labels = ['12 – 13 déc.', '2 – 3 janv.', '23 – 24 janv.', '30 – 31 janv.']
    const rows: TableRow[] = labels.map((label, id) => ({
      id,
      label,
      current: false,
      past: false,
      weekend: true,
      restricted: false,
      markers: [],
      cells: [{ text: 'Groupe Est', person: null, memberId: null, mine: false }],
    }))
    const plan: TablePlan = {
      orientation: 'duties',
      rowHead: 'weekend',
      columns: [{ key: 'duty-0', label: 'Marché couvert' }],
      rows,
      text: [],
    }
    const layout = fitTableSheet(plan, MEASURER)
    const widest = [{ text: '23 – 24 janv.', weight: 'bold' as const }]
    const room = textRoomIn(layout.labelWidth)
    expect(room - runsWidth(widest, MEASURER, layout.size)).toBeGreaterThanOrEqual(TABLE_TEXT_SAFETY)
    expect(layout.rows[2]).toBeCloseTo(layout.size * TABLE_LINE_HEIGHT + TABLE_ROW_SLACK, 5)
  })
})
