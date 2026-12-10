import { describe, expect, it } from 'vitest'
import { type WorkbookPart, WorkbookPartKind, WorkbookSection } from './workbook.type'
import { proposalViewOf } from './workbook-planning-view'
import type { WorkbookProposal } from './workbook-proposal.type'

// A candidate that retypes its item on placement: the view names the new type and the people it takes off, and tells
// only the members. Invented names and ids only.

const discussion: WorkbookPart = {
  number: 3,
  section: WorkbookSection.Ministry,
  title: 'Discussion sample',
  minutes: 6,
  kind: WorkbookPartKind.Discussion,
}

const proposal: WorkbookProposal = {
  changes: [],
  unplaced: [
    {
      part: discussion,
      candidates: [
        {
          itemId: 6,
          name: 'Own',
          retypes: {
            people: [
              { memberId: 9, roomName: null },
              { memberId: -3, roomName: null },
            ],
          },
        },
        { itemId: 7, name: 'Untyped' },
      ],
    },
  ],
  noTypedParts: false,
  summary: { fill: 0, retype: 0, add: 0, remove: 0, unplaced: 1 },
}

describe('proposalViewOf, a candidate that retypes its item', () => {
  it('names the new type, the people taken off and the members among them who are told', () => {
    const view = proposalViewOf({
      week: { start: '2031-09-01', reading: 'LIVRE IMAGINAIRE 1-2', issue: '2031-09' },
      published: true,
      proposal,
      facts: new Map(),
      typeName: type => `type:${type.presetKey ?? type.presetId}`,
      nameOf: person => (person.memberId === 9 ? 'Ana' : 'Visiteur'),
    })

    expect(view.unplaced[0]?.candidates).toEqual([
      {
        itemId: 6,
        name: 'Own',
        retype: { toTypeName: 'type:midweek-talk', people: ['Ana', 'Visiteur'], told: ['Ana'] },
      },
      { itemId: 7, name: 'Untyped' },
    ])
  })
})
