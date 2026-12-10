import { describe, expect, it } from 'vitest'
import { PartPresetKey } from './part-preset.type'
import { type WorkbookPart, WorkbookPartKind, WorkbookSection, type WorkbookWeek } from './workbook.type'
import { proposeFromWorkbook } from './workbook-proposal'
import type { ProposalItem } from './workbook-proposal.type'

// A part with no slot (a discussion) placed on a custom-typed item: the candidate says the type change it makes and the
// people it takes off. Invented names and ids only.

function item(
  id: number,
  name: string,
  presetKey: PartPresetKey | null,
  extra: Partial<ProposalItem> = {},
): ProposalItem {
  return {
    id,
    name,
    order: id,
    section: null,
    durationMin: null,
    topic: null,
    presetKey,
    presetId: null,
    people: [],
    roomIds: [],
    ...extra,
  }
}

const TYPED: [number, string, PartPresetKey][] = [
  [1, 'Chairman', PartPresetKey.Chairman],
  [2, 'Talk', PartPresetKey.MidweekTalk],
  [3, 'Reading', PartPresetKey.BibleReading],
  [4, 'Living', PartPresetKey.MidweekTalk],
  [5, 'Study', PartPresetKey.CongregationBibleStudy],
]

const week: WorkbookWeek = {
  start: '2031-09-01',
  reading: 'LIVRE IMAGINAIRE 1-2',
  parts: [
    { number: 1, section: WorkbookSection.Treasures, title: 'Talk sample', minutes: 10, kind: WorkbookPartKind.Talk },
    {
      number: 2,
      section: WorkbookSection.Treasures,
      title: 'Reading sample',
      minutes: 4,
      kind: WorkbookPartKind.BibleReading,
    },
    {
      number: 3,
      section: WorkbookSection.Ministry,
      title: 'Discussion sample',
      minutes: 6,
      kind: WorkbookPartKind.Discussion,
    },
    { number: 4, section: WorkbookSection.Living, title: 'Living sample', minutes: 15, kind: WorkbookPartKind.Talk },
    {
      number: 5,
      section: WorkbookSection.Living,
      title: 'Study sample',
      minutes: 30,
      kind: WorkbookPartKind.CongregationBibleStudy,
    },
  ],
}

const discussion: WorkbookPart = week.parts[2] as WorkbookPart

describe('an unplaced part with no slot, offered a custom-typed candidate', () => {
  it('says the type change and the people taken off, and offers nothing of the kind to an untyped candidate', () => {
    const items: ProposalItem[] = [
      ...TYPED.map(([id, name, key]) => item(id, name, key, { order: id })),
      item(6, 'Own', null, {
        presetId: 70,
        order: 6,
        people: [
          { memberId: 9, roomName: null },
          { memberId: -3, roomName: null },
        ],
      }),
      item(7, 'Untyped', null, { order: 7 }),
    ]
    const proposal = proposeFromWorkbook(items, week, {})

    const entry = proposal.unplaced.find(each => each.part.kind === WorkbookPartKind.Discussion)
    expect(entry?.part).toEqual(discussion)
    expect(entry?.candidates).toEqual([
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
    ])
  })
})
