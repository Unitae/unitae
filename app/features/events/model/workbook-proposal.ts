// Proposes the changes that turn a midweek programme into one workbook week. Client-safe and pure.
//
// Matching never reads names: it uses the system part types, the slots of the custom types the congregation mapped,
// and the program's order. An item of another type (chairman, prayer, other types) is never matched. A song is untyped,
// not a type: an untyped item is only a candidate for a part the person places by hand, and only inside a section (the
// section is never used for matching). The proposal itself never changes an untyped item or a custom type with no slot.

import { PartPresetKey } from './part-preset.type'
import { type WorkbookPart, WorkbookPartKind, WorkbookSection, type WorkbookWeek } from './workbook.type'
import {
  type ProposalItem,
  type ProposalItemRef,
  type ProposalTypeRef,
  type ProposedPartKind,
  type ProposedWorkbookPart,
  type UnplacedPart,
  WORKBOOK_SLOTS,
  type WorkbookChange,
  type WorkbookProposal,
  type WorkbookProposalSummary,
  type WorkbookSlot,
  type WorkbookSlotChoices,
} from './workbook-proposal.type'

/**
 * The system part type each kind a proposal places is proposed as. The chairman's talk has no entry: no region takes
 * it, so it can never be typed by a proposal.
 */
export const WORKBOOK_KIND_PRESET: Record<ProposedPartKind, PartPresetKey> = {
  [WorkbookPartKind.Talk]: PartPresetKey.MidweekTalk,
  [WorkbookPartKind.Gems]: PartPresetKey.MidweekTalk,
  [WorkbookPartKind.BibleReading]: PartPresetKey.BibleReading,
  [WorkbookPartKind.Demonstration]: PartPresetKey.SchoolDemonstration,
  [WorkbookPartKind.StudentTalk]: PartPresetKey.SchoolTalk,
  [WorkbookPartKind.Discussion]: PartPresetKey.MidweekTalk,
  [WorkbookPartKind.CongregationBibleStudy]: PartPresetKey.CongregationBibleStudy,
}

/** Whether a part is one a proposal places: every kind but the chairman's talk, which is no item of the programme. */
function isProposedPart(part: WorkbookPart): part is ProposedWorkbookPart {
  return part.kind !== WorkbookPartKind.ChairmanTalk
}

// What an item is for matching: a workbook slot (custom mapping, or a school/reading/study system type), or a
// midweek talk, which is placed by its position alone.
type ItemSlot = WorkbookSlot | 'talk'

interface PartGroups {
  treasures: ProposedWorkbookPart[]
  reading: ProposedWorkbookPart[]
  ministry: ProposedWorkbookPart[]
  living: ProposedWorkbookPart[]
  study: ProposedWorkbookPart[]
}

interface Regions {
  treasures: number[]
  reading: number[]
  ministry: number[]
  living: number[]
  study: number[]
}

interface Context {
  sorted: ProposalItem[]
  choices: WorkbookSlotChoices
  changes: WorkbookChange[]
  unplaced: UnplacedPart[]
  candidates: { itemId: number; name: string }[]
}

const ORDINAL_PART_FR = /^(\d+)(re|er|e|ème)(\s+partie)$/i
const ORDINAL_SUFFIX_KEPT = /^ème$/i
const ORDINAL_PART_EN = /^(\d+)(st|nd|rd|th)(\s+part)$/i
const ORDINAL_PART_PT = /^(\d+)(\.ª)(\s+parte)$/i
const TEENS = new Set([11, 12, 13])

/**
 * Whether an item with no slot may receive a part the person places. A custom-typed item is an assignment the
 * congregation made, so it may. An untyped one may only when it sits in a section: one outside every section is a song
 * or the like, never an assignment the workbook fills (a congregation's own song part is left alone).
 */
function mayReceive(item: ProposalItem): boolean {
  return item.presetId !== null || (item.section ?? '').trim() !== ''
}

function classify(item: ProposalItem, choices: WorkbookSlotChoices): ItemSlot | null {
  if (item.presetKey === null) {
    if (item.presetId === null) return null
    return WORKBOOK_SLOTS.find(slot => choices[slot] === item.presetId) ?? null
  }
  switch (item.presetKey) {
    case PartPresetKey.MidweekTalk:
      return 'talk'
    case PartPresetKey.BibleReading:
      return 'bible-reading'
    case PartPresetKey.SchoolDemonstration:
    case PartPresetKey.SchoolTalk:
      return 'ministry'
    case PartPresetKey.CongregationBibleStudy:
      return 'study'
    default:
      return null
  }
}

/**
 * Which slot a workbook part fills, when the congregation can map it to a custom type. Null for the parts no slot
 * takes (a discussion, a midweek talk outside the treasures and living sections).
 */
export function slotOfPart(part: WorkbookPart): WorkbookSlot | null {
  switch (part.kind) {
    case WorkbookPartKind.Gems:
      return 'gems'
    case WorkbookPartKind.BibleReading:
      return 'bible-reading'
    case WorkbookPartKind.Demonstration:
    case WorkbookPartKind.StudentTalk:
      return 'ministry'
    case WorkbookPartKind.CongregationBibleStudy:
      return 'study'
    case WorkbookPartKind.Talk:
      if (part.section === WorkbookSection.Treasures) return 'treasures-talk'
      if (part.section === WorkbookSection.Living) return 'living'
      return null
    case WorkbookPartKind.Discussion:
    case WorkbookPartKind.ChairmanTalk:
      return null
  }
}

/** The system type a workbook part is proposed as, when an item has to change type or be added. */
function targetFor(part: ProposedWorkbookPart): ProposalTypeRef {
  return { presetKey: WORKBOOK_KIND_PRESET[part.kind], presetId: null }
}

/** An item's type as a target: a system type by its key (the caller resolves it), a custom one by its id. */
function typeOf(item: ProposalItem): ProposalTypeRef {
  return item.presetKey != null
    ? { presetKey: item.presetKey, presetId: null }
    : { presetKey: null, presetId: item.presetId }
}

/**
 * Whether an item's type already fits the part: the part's system type, or the custom type the congregation chose for
 * its slot. A fitting item keeps its type: a choice never retypes the congregation's system-typed parts.
 */
function fits(item: ProposalItem, part: ProposedWorkbookPart, choices: WorkbookSlotChoices): boolean {
  if (item.presetKey === WORKBOOK_KIND_PRESET[part.kind]) return true
  const slot = slotOfPart(part)
  return slot != null && item.presetId != null && choices[slot] === item.presetId
}

/** « 1st », « 2nd », « 3rd », « 4th »: the English ordinal of a number, teens included (« 11th », « 12th »). */
function englishOrdinal(n: number): string {
  if (TEENS.has(n % 100)) return `${n}th`
  const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'
  return `${n}${suffix}`
}

/**
 * The name of the part after an ordinal part, in its edition's words: « 3e partie » → « 4e partie », « 1re partie » →
 * « 2e partie », « 3rd part » → « 4th part », « 3.ª parte » → « 4.ª parte ». Null for a name that is no ordinal part.
 */
export function nextOrdinalName(name: string): string | null {
  const fr = ORDINAL_PART_FR.exec(name)
  if (fr) {
    const suffix = ORDINAL_SUFFIX_KEPT.test(fr[2]) ? fr[2] : 'e'
    return `${Number(fr[1]) + 1}${suffix}${fr[3]}`
  }
  const en = ORDINAL_PART_EN.exec(name)
  if (en) return `${englishOrdinal(Number(en[1]) + 1)}${en[3]}`
  const pt = ORDINAL_PART_PT.exec(name)
  if (pt) return `${Number(pt[1]) + 1}${pt[2]}${pt[3]}`
  return null
}

function partGroups(parts: WorkbookPart[]): PartGroups {
  const sorted = parts.filter(isProposedPart).sort((a, b) => a.number - b.number)
  const of = (keep: (part: ProposedWorkbookPart) => boolean) => sorted.filter(keep)
  return {
    treasures: of(
      p =>
        p.section === WorkbookSection.Treasures &&
        (p.kind === WorkbookPartKind.Talk || p.kind === WorkbookPartKind.Gems),
    ),
    reading: of(p => p.kind === WorkbookPartKind.BibleReading),
    // A talk in the ministry is the chairman's, kept before its kind existed: no region takes it either.
    ministry: of(p => p.section === WorkbookSection.Ministry && p.kind !== WorkbookPartKind.Talk),
    living: of(p => p.section === WorkbookSection.Living && p.kind === WorkbookPartKind.Talk),
    study: of(p => p.kind === WorkbookPartKind.CongregationBibleStudy),
  }
}

// Finds each region as positions in the sorted items. The reading splits treasures from the rest; the ministry is
// the school run after it, and its midweek talks only when they sit before a later school item. Trailing midweek
// talks are living talks, except for as many as the workbook's discussion parts need that the school items cannot
// take: that is what keeps a discussion retyped to a midweek talk at the end of the ministry on the same region.
function locateRegions(slots: Array<ItemSlot | null>, groups: PartGroups): Regions {
  const n = slots.length
  const readingAt = slots.indexOf('bible-reading')
  const firstMinistryOrStudy = slots.findIndex(s => s === 'ministry' || s === 'study')
  const runStart = readingAt >= 0 ? readingAt + 1 : firstMinistryOrStudy >= 0 ? firstMinistryOrStudy : n
  const treasuresEnd = readingAt >= 0 ? readingAt : runStart
  const studyAt = slots.findIndex((s, i) => i >= runStart && s === 'study')
  const runEnd = studyAt >= 0 ? studyAt : n

  const run: number[] = []
  for (let i = runStart; i < runEnd; i++) {
    if (slots[i] === 'ministry' || slots[i] === 'talk' || slots[i] === 'living') run.push(i)
  }
  const schoolIndexes = run.filter(i => slots[i] === 'ministry')
  const lastSchool = schoolIndexes.at(-1) ?? -1
  const trailing = run.filter(i => i > lastSchool)
  const discussions = groups.ministry.filter(p => p.kind === WorkbookPartKind.Discussion).length
  const extra =
    lastSchool < 0
      ? 0
      : Math.max(
          0,
          Math.min(groups.ministry.length - schoolIndexes.length, trailing.length - groups.living.length, discussions),
        )
  const ministryEnd = extra > 0 ? trailing[extra - 1] : lastSchool

  return {
    treasures: slots.flatMap((s, i) =>
      i < treasuresEnd && (s === 'talk' || s === 'treasures-talk' || s === 'gems') ? [i] : [],
    ),
    reading: readingAt >= 0 ? [readingAt] : [],
    ministry: ministryEnd < 0 ? [] : run.filter(i => i <= ministryEnd),
    living: run.filter(i => i > ministryEnd && (slots[i] === 'talk' || slots[i] === 'living')),
    study: studyAt >= 0 ? [studyAt] : [],
  }
}

function matchItem(ctx: Context, item: ProposalItem, part: ProposedWorkbookPart): void {
  if (!fits(item, part, ctx.choices)) {
    ctx.changes.push({
      kind: 'retype',
      itemId: item.id,
      from: { presetKey: item.presetKey, presetId: item.presetId },
      to: targetFor(part),
      people: item.people,
    })
  }
  if (item.topic !== part.title || item.durationMin !== part.minutes) {
    ctx.changes.push({ kind: 'fill', itemId: item.id, topic: part.title, durationMin: part.minutes })
  }
}

/** The workbook's extra parts as copies of the region's last item, each after the one before. */
function addCopies(ctx: Context, last: ProposalItem, extraParts: ProposedWorkbookPart[]): void {
  let after: ProposalItemRef = { itemId: last.id }
  let copiedName = last.name
  for (const part of extraParts) {
    const name = nextOrdinalName(copiedName) ?? copiedName
    ctx.changes.push({
      kind: 'add',
      after,
      name,
      // The copy keeps the copied item's type when it fits the part, the part's system type otherwise.
      type: fits(last, part, ctx.choices) ? typeOf(last) : targetFor(part),
      topic: part.title,
      durationMin: part.minutes,
    })
    after = { addIndex: ctx.changes.length - 1 }
    copiedName = name
  }
}

function placeRegion(
  ctx: Context,
  regionIndexes: number[],
  parts: ProposedWorkbookPart[],
  options: { allowAdd: boolean; removeExtra: boolean },
): void {
  const region = regionIndexes.map(i => ctx.sorted[i])
  const paired = Math.min(region.length, parts.length)
  for (let k = 0; k < paired; k++) matchItem(ctx, region[k], parts[k])

  if (parts.length > region.length) {
    const extraParts = parts.slice(region.length)
    const last = region.at(-1)
    if (!options.allowAdd || last === undefined) {
      for (const part of extraParts) ctx.unplaced.push({ part, candidates: ctx.candidates })
      return
    }
    addCopies(ctx, last, extraParts)
    return
  }

  if (!options.removeExtra) return
  for (const item of region.slice(parts.length)) {
    ctx.changes.push({
      kind: 'remove',
      itemId: item.id,
      people: item.people,
      needsDecision: item.people.length > 0,
    })
  }
}

function summarize(changes: WorkbookChange[], unplaced: UnplacedPart[]): WorkbookProposalSummary {
  const count = (kind: WorkbookChange['kind']) => changes.filter(c => c.kind === kind).length
  return {
    fill: count('fill'),
    retype: count('retype'),
    add: count('add'),
    remove: count('remove'),
    unplaced: unplaced.length,
  }
}

/**
 * The changes that pre-fill a programme's items from one workbook week. `items` are the programme's items (any
 * order; sorted by `order`), `choices` the custom types mapped to workbook slots.
 */
export function proposeFromWorkbook(
  items: ProposalItem[],
  week: WorkbookWeek,
  choices: WorkbookSlotChoices = {},
): WorkbookProposal {
  const sorted = [...items].sort((a, b) => a.order - b.order || a.id - b.id)
  const slots = sorted.map(item => classify(item, choices))
  if (slots.every(slot => slot === null)) {
    return { changes: [], unplaced: [], noTypedParts: true, summary: summarize([], []) }
  }

  const groups = partGroups(week.parts)
  const regions = locateRegions(slots, groups)
  const ctx: Context = {
    sorted,
    choices,
    changes: [],
    unplaced: [],
    candidates: sorted
      .filter((item, i) => slots[i] === null && item.presetKey === null && mayReceive(item))
      .map(item => ({ itemId: item.id, name: item.name })),
  }

  placeRegion(ctx, regions.treasures, groups.treasures, { allowAdd: false, removeExtra: true })
  placeRegion(ctx, regions.reading, groups.reading, { allowAdd: false, removeExtra: false })
  placeRegion(ctx, regions.ministry, groups.ministry, { allowAdd: true, removeExtra: true })
  placeRegion(ctx, regions.living, groups.living, { allowAdd: true, removeExtra: true })
  placeRegion(ctx, regions.study, groups.study, { allowAdd: false, removeExtra: false })

  return {
    changes: ctx.changes,
    unplaced: ctx.unplaced,
    noTypedParts: false,
    summary: summarize(ctx.changes, ctx.unplaced),
  }
}
