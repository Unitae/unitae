import { describe, expect, it } from 'vitest'
import type { WorkbookProposalView } from './workbook-planning.type'
import { proposalAnswered, proposalRows, removalsToDecide } from './workbook-proposal-rows'

const part = (id: number, order: number, section: string, durationMin: number | null = null) => ({
  id,
  name: `Partie ${id}`,
  section,
  track: '',
  trackOrder: null,
  order,
  durationMin,
  presetId: null,
})

const view = (over: Partial<WorkbookProposalView> = {}): WorkbookProposalView => ({
  week: { start: '2031-09-01', reading: 'JÉRÉMIE 4-5', issue: '2031-09' },
  published: false,
  noTypedParts: false,
  items: {},
  added: [],
  unplaced: [],
  notified: [],
  fingerprint: 'fp',
  ...over,
})

const added = (key: string, afterItemId: number | null) => ({
  key,
  afterItemId,
  name: key,
  typeName: 'Sujet de l’école',
  topic: 'Un sujet inventé',
  durationMin: 4,
  copiedFromName: 'Partie 2',
  roomCount: 2,
})

describe('proposalRows', () => {
  it('keeps the programme’s order and puts each added part, and the ones chained to it, after its part', () => {
    const parts = [part(3, 3, 'B'), part(1, 1, 'A'), part(2, 2, 'B')]

    const rows = proposalRows(parts, view({ added: [added('add-0', 2), added('add-1', null)] }))

    expect(rows.map(row => row.key)).toEqual(['part-1', 'part-2', 'add-0', 'add-1', 'part-3'])
    expect(rows[2]).toMatchObject({ source: 'added', section: 'B' })
  })

  it('gives each row the duration it will have: the proposal’s, nothing for a part it removes', () => {
    const parts = [part(1, 1, 'A', 3), part(2, 2, 'A', 5), part(3, 3, 'A', 7)]

    const rows = proposalRows(
      parts,
      view({
        items: {
          1: { change: 'fill', topic: 'Un titre', durationMin: 10, previousDurationMin: 3 },
          2: { change: 'remove', people: [], needsDecision: false, told: [] },
        },
      }),
    )

    expect(rows.map(row => row.durationMin)).toEqual([10, null, 7])
  })
})

describe('what the proposal asks', () => {
  it('lists the removals of parts someone holds, and waits for every unplaced part', () => {
    const proposal = view({
      items: {
        4: { change: 'remove', people: ['Luc BERNARD'], needsDecision: true, told: ['Luc BERNARD'] },
        5: { change: 'remove', people: [], needsDecision: false, told: [] },
      },
      unplaced: [{ key: 'part-2', number: 2, title: 'Perles spirituelles', minutes: 10, candidates: [] }],
    })

    expect(removalsToDecide(proposal)).toEqual([4])
    expect(proposalAnswered(proposal, {})).toBe(false)
    expect(proposalAnswered(proposal, { 'part-2': null })).toBe(true)
  })
})
