import { describe, expect, it } from 'vitest'
import { PartPresetKey } from './part-preset.type'
import { WorkbookPartKind, WorkbookSection, type WorkbookWeek } from './workbook.type'
import { proposeFromWorkbook, WORKBOOK_KIND_PRESET } from './workbook-proposal'
import type { ProposalItem, ProposalTypeRef, WorkbookChange, WorkbookSlotChoices } from './workbook-proposal.type'

// Invented ids for the system presets. The model never reads these: callers resolve them from the database.
const SYSTEM_IDS: Partial<Record<PartPresetKey, number>> = {
  [PartPresetKey.MidweekTalk]: 100,
  [PartPresetKey.BibleReading]: 101,
  [PartPresetKey.SchoolDemonstration]: 102,
  [PartPresetKey.SchoolTalk]: 103,
  [PartPresetKey.CongregationBibleStudy]: 104,
  [PartPresetKey.Chairman]: 105,
  [PartPresetKey.Prayer]: 106,
}

type Row = [WorkbookSection, WorkbookPartKind, string, number]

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
    presetId: presetKey === null ? null : (SYSTEM_IDS[presetKey] ?? null),
    people: [],
    roomIds: [],
    ...extra,
  }
}

function custom(id: number, name: string, presetId: number, extra: Partial<ProposalItem> = {}): ProposalItem {
  return item(id, name, null, { presetId, ...extra })
}

// The default template: chairman, two treasures talks, reading, three ministry parts, two living talks, study,
// prayer. Names are invented and never change in any proposal.
function defaultItems(): ProposalItem[] {
  return [
    item(1, 'Chairman', PartPresetKey.Chairman),
    item(2, 'Part 1', PartPresetKey.MidweekTalk),
    item(3, 'Part 2', PartPresetKey.MidweekTalk),
    item(4, 'Reading', PartPresetKey.BibleReading),
    item(5, '1re partie', PartPresetKey.SchoolDemonstration),
    item(6, '2e partie', PartPresetKey.SchoolTalk),
    item(7, '3e partie', PartPresetKey.SchoolTalk),
    item(8, 'Living 1', PartPresetKey.MidweekTalk),
    item(9, 'Living 2', PartPresetKey.MidweekTalk),
    item(10, 'Study', PartPresetKey.CongregationBibleStudy),
    item(11, 'Prayer', PartPresetKey.Prayer),
  ]
}

const DEFAULT_ROWS: Row[] = [
  [WorkbookSection.Treasures, WorkbookPartKind.Talk, 'Topic A', 10],
  [WorkbookSection.Treasures, WorkbookPartKind.Gems, 'Topic B', 10],
  [WorkbookSection.Treasures, WorkbookPartKind.BibleReading, 'Topic C', 4],
  [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic D', 4],
  [WorkbookSection.Ministry, WorkbookPartKind.StudentTalk, 'Topic E', 3],
  [WorkbookSection.Ministry, WorkbookPartKind.StudentTalk, 'Topic F', 4],
  [WorkbookSection.Living, WorkbookPartKind.Talk, 'Topic G', 15],
  [WorkbookSection.Living, WorkbookPartKind.Talk, 'Topic H', 15],
  [WorkbookSection.Living, WorkbookPartKind.CongregationBibleStudy, 'Study topic', 30],
]

function week(rows: Row[] = DEFAULT_ROWS): WorkbookWeek {
  return {
    start: '2031-01-06',
    reading: 'INVENTED 1-2',
    parts: rows.map(([section, kind, title, minutes], index) => ({
      number: index + 1,
      section,
      kind,
      title,
      minutes,
    })),
  }
}

// Applies a proposal the way the caller will, so a second proposal can be checked for idempotence.
function presetIdOf(ref: ProposalTypeRef): number | null {
  if (ref.presetId !== null) return ref.presetId
  return ref.presetKey === null ? null : (SYSTEM_IDS[ref.presetKey] ?? null)
}

function applyChange(result: ProposalItem[], change: Exclude<WorkbookChange, { kind: 'add' }>): ProposalItem[] {
  if (change.kind === 'remove') return result.filter(i => i.id !== change.itemId)
  for (const target of result.filter(i => i.id === change.itemId)) {
    if (change.kind === 'fill') {
      target.topic = change.topic
      target.durationMin = change.durationMin
    } else {
      target.presetKey = change.to.presetKey
      target.presetId = presetIdOf(change.to)
    }
  }
  return result
}

// Applies a proposal the way the caller will, so a second proposal can be checked for idempotence.
function apply(items: ProposalItem[], changes: WorkbookChange[]): ProposalItem[] {
  let result = items.map(i => ({ ...i }))
  const createdIds: number[] = []
  let nextId = 1000
  changes.forEach((change, index) => {
    if (change.kind === 'add') {
      const afterId = 'itemId' in change.after ? change.after.itemId : createdIds[change.after.addIndex]
      const position = result.findIndex(i => i.id === afterId)
      createdIds[index] = nextId
      const added = item(nextId, change.name, change.type.presetKey, {
        presetId: presetIdOf(change.type),
        topic: change.topic,
        durationMin: change.durationMin,
      })
      result.splice(position + 1, 0, added)
      nextId++
      return
    }
    result = applyChange(result, change)
  })
  return result.map((i, order) => ({ ...i, order }))
}

function nonFills(changes: WorkbookChange[]): WorkbookChange[] {
  return changes.filter(change => change.kind !== 'fill')
}

// The rows of the default template with one extra ministry student talk after the third ministry part.
function ministryWithFourth(): Row[] {
  return [
    ...DEFAULT_ROWS.slice(0, 6),
    [WorkbookSection.Ministry, WorkbookPartKind.StudentTalk, 'Topic X', 4],
    ...DEFAULT_ROWS.slice(6),
  ]
}

describe('WORKBOOK_KIND_PRESET', () => {
  it('maps each workbook kind to its system part type', () => {
    expect(WORKBOOK_KIND_PRESET[WorkbookPartKind.Talk]).toBe(PartPresetKey.MidweekTalk)
    expect(WORKBOOK_KIND_PRESET[WorkbookPartKind.Gems]).toBe(PartPresetKey.MidweekTalk)
    expect(WORKBOOK_KIND_PRESET[WorkbookPartKind.Discussion]).toBe(PartPresetKey.MidweekTalk)
    expect(WORKBOOK_KIND_PRESET[WorkbookPartKind.BibleReading]).toBe(PartPresetKey.BibleReading)
    expect(WORKBOOK_KIND_PRESET[WorkbookPartKind.Demonstration]).toBe(PartPresetKey.SchoolDemonstration)
    expect(WORKBOOK_KIND_PRESET[WorkbookPartKind.StudentTalk]).toBe(PartPresetKey.SchoolTalk)
    expect(WORKBOOK_KIND_PRESET[WorkbookPartKind.CongregationBibleStudy]).toBe(PartPresetKey.CongregationBibleStudy)
  })
})

describe('proposeFromWorkbook', () => {
  it('fills the default template and leaves the chairman and prayer untouched', () => {
    const proposal = proposeFromWorkbook(defaultItems(), week(), {})

    expect(proposal.changes).toEqual([
      { kind: 'fill', itemId: 2, topic: 'Topic A', durationMin: 10 },
      { kind: 'fill', itemId: 3, topic: 'Topic B', durationMin: 10 },
      { kind: 'fill', itemId: 4, topic: 'Topic C', durationMin: 4 },
      { kind: 'fill', itemId: 5, topic: 'Topic D', durationMin: 4 },
      { kind: 'fill', itemId: 6, topic: 'Topic E', durationMin: 3 },
      { kind: 'fill', itemId: 7, topic: 'Topic F', durationMin: 4 },
      { kind: 'fill', itemId: 8, topic: 'Topic G', durationMin: 15 },
      { kind: 'fill', itemId: 9, topic: 'Topic H', durationMin: 15 },
      { kind: 'fill', itemId: 10, topic: 'Study topic', durationMin: 30 },
    ])
    expect(proposal.unplaced).toEqual([])
    expect(proposal.noTypedParts).toBe(false)
    expect(proposal.summary).toEqual({ fill: 9, retype: 0, add: 0, remove: 0, unplaced: 0 })
  })

  it('adds a fourth ministry part after the last ministry item, renamed to the next ordinal', () => {
    const proposal = proposeFromWorkbook(defaultItems(), week(ministryWithFourth()), {})

    expect(nonFills(proposal.changes)).toEqual([
      {
        kind: 'add',
        after: { itemId: 7 },
        name: '4e partie',
        type: { presetKey: PartPresetKey.SchoolTalk, presetId: null },
        topic: 'Topic X',
        durationMin: 4,
      },
    ])
  })

  it('keeps the copied name when it is not an ordinal', () => {
    const items = defaultItems().map(i => (i.id === 7 ? { ...i, name: 'Talk' } : i))
    const proposal = proposeFromWorkbook(items, week(ministryWithFourth()), {})

    expect(nonFills(proposal.changes)).toContainEqual(expect.objectContaining({ kind: 'add', name: 'Talk' }))
  })

  it('chains several added ministry parts, each copying the previous one', () => {
    const rows: Row[] = [
      ...DEFAULT_ROWS.slice(0, 6),
      [WorkbookSection.Ministry, WorkbookPartKind.StudentTalk, 'Topic X', 4],
      [WorkbookSection.Ministry, WorkbookPartKind.StudentTalk, 'Topic Y', 4],
      ...DEFAULT_ROWS.slice(6),
    ]
    const proposal = proposeFromWorkbook(defaultItems(), week(rows), {})
    const adds = proposal.changes.filter(c => c.kind === 'add')
    const firstIndex = proposal.changes.indexOf(adds[0])

    expect(adds).toEqual([
      expect.objectContaining({ kind: 'add', after: { itemId: 7 }, name: '4e partie', topic: 'Topic X' }),
      expect.objectContaining({ kind: 'add', after: { addIndex: firstIndex }, name: '5e partie', topic: 'Topic Y' }),
    ])
  })

  it('removes the last living talk when the workbook has one, and asks no decision when it is empty', () => {
    const rows: Row[] = [...DEFAULT_ROWS.slice(0, 6), DEFAULT_ROWS[6], DEFAULT_ROWS[8]]
    const proposal = proposeFromWorkbook(defaultItems(), week(rows), {})

    expect(nonFills(proposal.changes)).toEqual([{ kind: 'remove', itemId: 9, people: [], needsDecision: false }])
    expect(proposal.changes).toContainEqual({ kind: 'fill', itemId: 8, topic: 'Topic G', durationMin: 15 })
  })

  it('asks a decision before removing a living talk that has someone assigned', () => {
    const items = defaultItems().map(i => (i.id === 9 ? { ...i, people: [{ memberId: 42, roomName: null }] } : i))
    const rows: Row[] = [...DEFAULT_ROWS.slice(0, 6), DEFAULT_ROWS[6], DEFAULT_ROWS[8]]
    const proposal = proposeFromWorkbook(items, week(rows), {})

    expect(nonFills(proposal.changes)).toEqual([
      { kind: 'remove', itemId: 9, people: [{ memberId: 42, roomName: null }], needsDecision: true },
    ])
  })

  it('retypes a discussion part whose matched item is a school demonstration, and lists who was assigned', () => {
    const items = defaultItems().map(i =>
      i.id === 6
        ? {
            ...i,
            presetKey: PartPresetKey.SchoolDemonstration,
            presetId: SYSTEM_IDS[PartPresetKey.SchoolDemonstration] ?? null,
            people: [{ memberId: 42, roomName: 'Room B' }],
          }
        : i,
    )
    const rows: Row[] = [
      ...DEFAULT_ROWS.slice(0, 3),
      [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic D', 4],
      [WorkbookSection.Ministry, WorkbookPartKind.Discussion, 'Topic E', 3],
      [WorkbookSection.Ministry, WorkbookPartKind.StudentTalk, 'Topic F', 4],
      ...DEFAULT_ROWS.slice(6),
    ]
    const proposal = proposeFromWorkbook(items, week(rows), {})

    expect(proposal.changes).toContainEqual({
      kind: 'retype',
      itemId: 6,
      from: { presetKey: PartPresetKey.SchoolDemonstration, presetId: SYSTEM_IDS[PartPresetKey.SchoolDemonstration] },
      to: { presetKey: PartPresetKey.MidweekTalk, presetId: null },
      people: [{ memberId: 42, roomName: 'Room B' }],
    })
    expect(proposal.summary.retype).toBe(1)
    expect(proposal.summary.remove).toBe(0)
  })

  it('retypes a demonstration item when the workbook part is a student talk', () => {
    const items: ProposalItem[] = [
      item(4, 'Reading', PartPresetKey.BibleReading),
      item(5, 'Part A', PartPresetKey.SchoolDemonstration),
      item(6, 'Part B', PartPresetKey.SchoolDemonstration, { people: [{ memberId: 7, roomName: null }] }),
      item(10, 'Study', PartPresetKey.CongregationBibleStudy),
    ]
    const rows: Row[] = [
      [WorkbookSection.Treasures, WorkbookPartKind.BibleReading, 'Topic C', 4],
      [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic D', 4],
      [WorkbookSection.Ministry, WorkbookPartKind.StudentTalk, 'Topic E', 3],
      [WorkbookSection.Living, WorkbookPartKind.CongregationBibleStudy, 'Study topic', 30],
    ]
    const proposal = proposeFromWorkbook(items, week(rows), {})

    expect(proposal.changes).toContainEqual({
      kind: 'retype',
      itemId: 6,
      from: { presetKey: PartPresetKey.SchoolDemonstration, presetId: SYSTEM_IDS[PartPresetKey.SchoolDemonstration] },
      to: { presetKey: PartPresetKey.SchoolTalk, presetId: null },
      people: [{ memberId: 7, roomName: null }],
    })
  })

  it('maps a workbook slot to the custom type the congregation chose', () => {
    const items = defaultItems().map(i => (i.id === 2 ? custom(2, 'Own talk', 200) : i))
    const choices: WorkbookSlotChoices = { 'treasures-talk': 200 }
    const proposal = proposeFromWorkbook(items, week(), choices)

    expect(proposal.changes).toContainEqual({ kind: 'fill', itemId: 2, topic: 'Topic A', durationMin: 10 })
    expect(proposal.changes.some(c => c.kind === 'retype')).toBe(false)
    expect(proposal.unplaced).toEqual([])
  })

  it('counts an item of the custom type chosen for a slot as fitting, and never retypes system-typed items to it', () => {
    const items = defaultItems().map(i => (i.id === 6 ? custom(6, '2e partie', 300) : i))
    const proposal = proposeFromWorkbook(items, week(), { ministry: 300 })

    expect(proposal.changes.filter(c => c.kind === 'retype')).toEqual([])
    expect(proposal.changes).toContainEqual(expect.objectContaining({ kind: 'fill', itemId: 6 }))
  })

  it('proposes nothing and flags the programme when none of its parts has a system type', () => {
    const items = [
      item(1, 'Chairman', PartPresetKey.Chairman),
      item(2, 'Song', null),
      item(3, 'Other', null),
      item(4, 'Prayer', PartPresetKey.Prayer),
    ]
    const proposal = proposeFromWorkbook(items, week(), {})

    expect(proposal).toEqual({
      changes: [],
      unplaced: [],
      noTypedParts: true,
      summary: { fill: 0, retype: 0, add: 0, remove: 0, unplaced: 0 },
    })
  })

  it('lists the reading as unplaced, with the congregation own items as candidates, when no reading item exists', () => {
    const items = defaultItems()
      .filter(i => i.id !== 4)
      .concat([item(12, 'Spare', null, { order: 12, section: 'Section' }), custom(13, 'Own', 70, { order: 13 })])
    const proposal = proposeFromWorkbook(items, week(), {})

    expect(proposal.unplaced).toEqual([
      {
        part: week().parts[2],
        candidates: [
          { itemId: 12, name: 'Spare' },
          { itemId: 13, name: 'Own' },
        ],
      },
    ])
    expect(proposal.changes).toContainEqual({ kind: 'fill', itemId: 2, topic: 'Topic A', durationMin: 10 })
  })

  it('never offers an untyped part outside every section, as a song between sections is: not an assignment', () => {
    const items = defaultItems()
      .filter(i => i.id !== 4)
      .concat([item(12, 'Song', null, { order: 12, section: '' }), item(14, 'Between', null, { order: 14 })])
    const proposal = proposeFromWorkbook(items, week(), {})

    expect(proposal.unplaced).toEqual([{ part: week().parts[2], candidates: [] }])
  })

  it('places one treasures talk when fewer than two sit before the reading, and lists the gems as unplaced', () => {
    const items = defaultItems()
      .filter(i => i.id !== 3)
      .concat([item(12, 'Spare', null, { order: 12, section: 'Section' })])
    const proposal = proposeFromWorkbook(items, week(), {})

    expect(proposal.unplaced).toEqual([{ part: week().parts[1], candidates: [{ itemId: 12, name: 'Spare' }] }])
    expect(proposal.changes).toContainEqual({ kind: 'fill', itemId: 2, topic: 'Topic A', durationMin: 10 })
  })

  it('lists every ministry part as unplaced when the programme has no ministry item to copy', () => {
    const items = defaultItems().filter(i => ![5, 6, 7].includes(i.id))
    const proposal = proposeFromWorkbook(items, week(), {})

    expect(proposal.unplaced.map(u => u.part.number)).toEqual([4, 5, 6])
    expect(proposal.changes.some(c => c.kind === 'add')).toBe(false)
    expect(proposal.changes).toContainEqual({ kind: 'fill', itemId: 8, topic: 'Topic G', durationMin: 15 })
  })

  it('never renames an item, whatever the workbook title', () => {
    const items = defaultItems()
    const proposal = proposeFromWorkbook(items, week(ministryWithFourth()), {})
    const applied = apply(items, proposal.changes)

    expect(applied.filter(i => i.id <= 11).map(i => i.name)).toEqual(items.map(i => i.name))
  })

  it('ignores the chairman talk that opens the ministry: three demonstrations fill three items, nothing else', () => {
    const items = defaultItems().map(i =>
      i.id === 6 || i.id === 7 ? item(i.id, i.name, PartPresetKey.SchoolDemonstration) : i,
    )
    const rows: Row[] = [
      ...DEFAULT_ROWS.slice(0, 3),
      [WorkbookSection.Ministry, WorkbookPartKind.ChairmanTalk, 'Topic K', 2],
      [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic L', 3],
      [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic M', 4],
      [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic N', 5],
      ...DEFAULT_ROWS.slice(6),
    ]
    const proposal = proposeFromWorkbook(items, week(rows), {})

    expect(proposal.changes.map(change => [change.kind, 'itemId' in change ? change.itemId : null])).toEqual([
      ['fill', 2],
      ['fill', 3],
      ['fill', 4],
      ['fill', 5],
      ['fill', 6],
      ['fill', 7],
      ['fill', 8],
      ['fill', 9],
      ['fill', 10],
    ])
    expect(proposal.unplaced).toEqual([])
    expect(proposal.summary).toMatchObject({ retype: 0, add: 0, remove: 0, unplaced: 0 })
  })

  it('reads a ministry talk kept before the chairman kind existed as the chairman talk: it is ignored the same way', () => {
    const items = defaultItems().map(i =>
      i.id === 6 || i.id === 7 ? item(i.id, i.name, PartPresetKey.SchoolDemonstration) : i,
    )
    const withChairman = (kind: WorkbookPartKind) =>
      week([
        ...DEFAULT_ROWS.slice(0, 3),
        [WorkbookSection.Ministry, kind, 'Topic K', 2],
        [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic L', 3],
        [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic M', 4],
        [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic N', 5],
        ...DEFAULT_ROWS.slice(6),
      ])

    expect(proposeFromWorkbook(items, withChairman(WorkbookPartKind.Talk), {})).toEqual(
      proposeFromWorkbook(items, withChairman(WorkbookPartKind.ChairmanTalk), {}),
    )
  })

  it('proposes nothing again after the chairman talk is in the week, once applied', () => {
    const items = defaultItems()
    const rows: Row[] = [
      ...DEFAULT_ROWS.slice(0, 3),
      [WorkbookSection.Ministry, WorkbookPartKind.ChairmanTalk, 'Topic K', 2],
      ...DEFAULT_ROWS.slice(3),
    ]
    const first = proposeFromWorkbook(items, week(rows), {})
    const second = proposeFromWorkbook(apply(items, first.changes), week(rows), {})

    expect(second.changes).toEqual([])
    expect(second.unplaced).toEqual([])
  })

  it('proposes nothing once its own proposal has been applied', () => {
    const items = defaultItems()
    const first = proposeFromWorkbook(items, week(), {})
    const second = proposeFromWorkbook(apply(items, first.changes), week(), {})

    expect(second.changes).toEqual([])
    expect(second.unplaced).toEqual([])
  })

  it('proposes nothing once an added ministry part has been applied', () => {
    const items = defaultItems()
    const first = proposeFromWorkbook(items, week(ministryWithFourth()), {})
    const second = proposeFromWorkbook(apply(items, first.changes), week(ministryWithFourth()), {})

    expect(second.changes).toEqual([])
  })

  it('proposes nothing again after a discussion last in the ministry is retyped, or after an added discussion', () => {
    const discussionLast: Row[] = [
      ...DEFAULT_ROWS.slice(0, 3),
      [WorkbookSection.Ministry, WorkbookPartKind.Demonstration, 'Topic D', 4],
      [WorkbookSection.Ministry, WorkbookPartKind.StudentTalk, 'Topic E', 3],
      [WorkbookSection.Ministry, WorkbookPartKind.Discussion, 'Topic F', 4],
      ...DEFAULT_ROWS.slice(6),
    ]
    const addedDiscussion: Row[] = [
      ...DEFAULT_ROWS.slice(0, 6),
      [WorkbookSection.Ministry, WorkbookPartKind.Discussion, 'Topic Z', 4],
      ...DEFAULT_ROWS.slice(6),
    ]

    for (const rows of [discussionLast, addedDiscussion]) {
      const items = defaultItems()
      const first = proposeFromWorkbook(items, week(rows), {})
      const second = proposeFromWorkbook(apply(items, first.changes), week(rows), {})

      expect(second.changes).toEqual([])
    }
  })

  it('removes the last ministry item when the workbook has fewer ministry parts, and asks a decision only if it is held', () => {
    const rows = DEFAULT_ROWS.filter((_, index) => index !== 5)

    const free = proposeFromWorkbook(defaultItems(), week(rows), {})
    expect(nonFills(free.changes)).toEqual([{ kind: 'remove', itemId: 7, people: [], needsDecision: false }])

    const held = defaultItems().map(i => (i.id === 7 ? { ...i, people: [{ memberId: 42, roomName: null }] } : i))
    const withHolder = proposeFromWorkbook(held, week(rows), {})
    expect(nonFills(withHolder.changes)).toEqual([
      { kind: 'remove', itemId: 7, people: [{ memberId: 42, roomName: null }], needsDecision: true },
    ])
  })

  it('removes an extra treasures talk when the workbook has only one, keeping the gems it has', () => {
    const rows = DEFAULT_ROWS.filter((_, index) => index !== 1)
    const proposal = proposeFromWorkbook(defaultItems(), week(rows), {})

    expect(nonFills(proposal.changes)).toEqual([{ kind: 'remove', itemId: 3, people: [], needsDecision: false }])
    expect(proposal.unplaced).toEqual([])
  })

  it('adds a living talk after the last living item when the workbook has one more, copying its type', () => {
    const rows: Row[] = [
      ...DEFAULT_ROWS.slice(0, 8),
      [WorkbookSection.Living, WorkbookPartKind.Talk, 'Topic I', 15],
      DEFAULT_ROWS[8],
    ]
    const proposal = proposeFromWorkbook(defaultItems(), week(rows), {})

    expect(nonFills(proposal.changes)).toEqual([
      {
        kind: 'add',
        after: { itemId: 9 },
        name: 'Living 2',
        type: { presetKey: PartPresetKey.MidweekTalk, presetId: null },
        topic: 'Topic I',
        durationMin: 15,
      },
    ])
  })

  it('copies a custom type that fits the slot onto an added ministry part, not the system type', () => {
    const items = defaultItems().map(i => (i.id === 7 ? custom(7, '3e partie', 300) : i))
    const proposal = proposeFromWorkbook(items, week(ministryWithFourth()), { ministry: 300 })

    expect(nonFills(proposal.changes)).toEqual([
      {
        kind: 'add',
        after: { itemId: 7 },
        name: '4e partie',
        type: { presetKey: null, presetId: 300 },
        topic: 'Topic X',
        durationMin: 4,
      },
    ])
  })

  it('is idempotent with slot choices: a custom type chosen for each slot, added parts included', () => {
    const items = defaultItems()
      .map(i => (i.id === 2 ? custom(2, 'Own talk', 200) : i))
      .map(i => (i.id === 7 ? custom(7, '3e partie', 300) : i))
    const choices: WorkbookSlotChoices = { 'treasures-talk': 200, ministry: 300 }
    const first = proposeFromWorkbook(items, week(ministryWithFourth()), choices)
    const applied = apply(items, first.changes)
    const second = proposeFromWorkbook(applied, week(ministryWithFourth()), choices)

    expect(first.changes.some(c => c.kind === 'add' && c.type.presetId === 300)).toBe(true)
    expect(second.changes).toEqual([])
    expect(second.unplaced).toEqual([])
  })
})
