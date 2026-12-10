// What « Modifier le planning » draws of a workbook proposal: the engine's changes, named for the page. Pure and
// client-safe: the server reads the names and the items' facts, this maps them.

import type { WorkbookPartKind } from './workbook.type'
import type {
  WorkbookAddedPart,
  WorkbookItemChange,
  WorkbookProposalView,
  WorkbookUnplacedCandidate,
  WorkbookUnplacedPart,
  WorkbookWeekRef,
} from './workbook-planning.type'
import { WORKBOOK_KIND_PRESET } from './workbook-proposal'
import type {
  ProposalItemRef,
  ProposalPerson,
  ProposalTypeRef,
  UnplacedCandidate,
  WorkbookChange,
  WorkbookProposal,
} from './workbook-proposal.type'

// An external speaker holds a part without a member: the proposal carries them as a person with the negated id of the
// speaker, so a part held by one is still « someone » (needsDecision) and is named, but never told by notice.
export const externalPersonId = (externalSpeakerId: number): number => -externalSpeakerId

export const isExternalPerson = (person: { memberId: number }): boolean => person.memberId < 0

/** What the view needs of an item of the programme as it is today. */
export interface ViewFacts {
  id: number
  name: string
  durationMin: number | null
  topic: string
  /** The name of its type, null when it has none. */
  typeName: string | null
  /** The rooms it is held in (rows), for the copies of an added part. */
  roomCount: number
}

export interface ProposalViewInput {
  week: WorkbookWeekRef
  published: boolean
  proposal: WorkbookProposal
  facts: ReadonlyMap<number, ViewFacts>
  typeName: (type: ProposalTypeRef) => string
  nameOf: (person: ProposalPerson) => string
}

/** The item an added part copies its rooms and roles from: the anchor, followed back through chained adds. */
export function copySourceOf(changes: WorkbookProposal['changes'], ref: ProposalItemRef): number | null {
  let current: ProposalItemRef = ref
  for (let guard = 0; guard <= changes.length; guard++) {
    if ('itemId' in current) return current.itemId
    const change = changes[current.addIndex]
    if (change?.kind !== 'add') return null
    current = change.after
  }
  return null
}

function distinct(names: string[]): string[] {
  return [...new Set(names)]
}

/** The names of the people a change takes a part from, the external speakers left out (they are never told). */
function membersOf(people: ProposalPerson[], nameOf: ProposalViewInput['nameOf']): string[] {
  return people.filter(person => !isExternalPerson(person)).map(nameOf)
}

interface Accumulator {
  items: Record<number, WorkbookItemChange>
  added: WorkbookAddedPart[]
  notified: string[]
}

/** The item entry a fill, a retype or a removal makes; an add goes to `added`. */
function changeEntry(
  input: ProposalViewInput,
  change: WorkbookChange,
  retypeFill: ReadonlyMap<number, { topic: string; durationMin: number }>,
  acc: Accumulator,
  index: number,
): void {
  if (change.kind === 'add') {
    acc.added.push(addedEntry(input, change, index))
    return
  }
  const current = input.facts.get(change.itemId)
  if (change.kind === 'fill') {
    acc.items[change.itemId] = {
      change: 'fill',
      topic: change.topic,
      durationMin: change.durationMin,
      previousDurationMin: current?.durationMin ?? null,
    }
    return
  }
  if (change.kind === 'retype') {
    const filled = retypeFill.get(change.itemId)
    acc.items[change.itemId] = {
      change: 'retype',
      // A retyped item whose topic and length already fit has no fill: they are what it holds.
      topic: filled?.topic ?? current?.topic ?? '',
      durationMin: filled?.durationMin ?? current?.durationMin ?? 0,
      previousDurationMin: current?.durationMin ?? null,
      fromTypeName: current?.typeName ?? null,
      toTypeName: input.typeName(change.to),
      people: distinct(change.people.map(input.nameOf)),
      told: distinct(membersOf(change.people, input.nameOf)),
    }
    acc.notified.push(...membersOf(change.people, input.nameOf))
    return
  }
  acc.items[change.itemId] = {
    change: 'remove',
    people: distinct(change.people.map(input.nameOf)),
    needsDecision: change.needsDecision,
    told: distinct(membersOf(change.people, input.nameOf)),
  }
  acc.notified.push(...membersOf(change.people, input.nameOf))
}

/** The part an add makes, named for the page; it copies its rooms and roles from the item it starts from. */
function addedEntry(input: ProposalViewInput, change: Extract<WorkbookChange, { kind: 'add' }>, index: number) {
  const source = input.facts.get(copySourceOf(input.proposal.changes, change.after) ?? -1)
  return {
    key: `add-${index}`,
    afterItemId: 'itemId' in change.after ? change.after.itemId : null,
    name: change.name,
    typeName: input.typeName(change.type),
    topic: change.topic,
    durationMin: change.durationMin,
    copiedFromName: source?.name ?? '',
    roomCount: source?.roomCount ?? 0,
  }
}

/** A candidate as the page names it; one that retypes its item also says the type and the people it takes off. */
function candidateOf(
  input: ProposalViewInput,
  kind: WorkbookPartKind,
  candidate: UnplacedCandidate,
): WorkbookUnplacedCandidate {
  if (candidate.retypes == null) return { itemId: candidate.itemId, name: candidate.name }
  const people = candidate.retypes.people
  return {
    itemId: candidate.itemId,
    name: candidate.name,
    retype: {
      toTypeName: input.typeName({ presetKey: WORKBOOK_KIND_PRESET[kind], presetId: null }),
      people: distinct(people.map(input.nameOf)),
      told: distinct(membersOf(people, input.nameOf)),
    },
  }
}

/** The view of a proposal. `facts` are the programme's items as they are now, by id. */
export function proposalViewOf(input: ProposalViewInput): WorkbookProposalView {
  const { week, published, proposal } = input
  // A retyped item's fill is carried by its retype: one entry per item.
  const retyped = new Set(proposal.changes.flatMap(change => (change.kind === 'retype' ? [change.itemId] : [])))
  const retypeFill = new Map(
    proposal.changes.flatMap(change =>
      change.kind === 'fill' && retyped.has(change.itemId)
        ? [[change.itemId, { topic: change.topic, durationMin: change.durationMin }] as const]
        : [],
    ),
  )
  const acc: Accumulator = { items: {}, added: [], notified: [] }
  proposal.changes.forEach((change, index) => {
    if (change.kind === 'fill' && retyped.has(change.itemId)) return
    changeEntry(input, change, retypeFill, acc, index)
  })

  const unplaced: WorkbookUnplacedPart[] = proposal.unplaced.map(entry => ({
    key: `part-${entry.part.number}`,
    number: entry.part.number,
    title: entry.part.title,
    minutes: entry.part.minutes,
    candidates: entry.candidates.map(candidate => candidateOf(input, entry.part.kind, candidate)),
  }))

  return {
    week,
    published,
    noTypedParts: proposal.noTypedParts,
    items: acc.items,
    added: acc.added,
    unplaced,
    notified: published ? distinct(acc.notified) : [],
    fingerprint: fingerprintOf(proposal, week.issue),
  }
}

function typeKey(type: ProposalTypeRef): string {
  return `${type.presetKey ?? ''}:${type.presetId ?? ''}`
}

function itemRefKey(ref: ProposalItemRef): string {
  return 'itemId' in ref ? `item-${ref.itemId}` : `add-${ref.addIndex}`
}

function personIds(people: ProposalPerson[]): number[] {
  return people.map(person => person.memberId).sort((a, b) => a - b)
}

/**
 * Every change the page shows, as ids and keys only (never a display name: it depends on the locale), and the unplaced
 * parts with their candidates, with the week's issue. The apply refuses a decision made on another fingerprint, so a
 * change made meanwhile is never read as consent.
 */
export function fingerprintOf(proposal: WorkbookProposal, issue: string): string {
  const changes = proposal.changes.map(change => {
    if (change.kind === 'fill') return ['fill', change.itemId, change.topic, change.durationMin]
    if (change.kind === 'retype') {
      return ['retype', change.itemId, typeKey(change.from), typeKey(change.to), personIds(change.people)]
    }
    if (change.kind === 'add') {
      return ['add', itemRefKey(change.after), typeKey(change.type), change.name, change.topic, change.durationMin]
    }
    return ['remove', change.itemId, change.needsDecision, personIds(change.people)]
  })
  const unplaced = proposal.unplaced.map(entry => [
    entry.part.number,
    entry.part.kind,
    entry.part.title,
    entry.part.minutes,
    entry.candidates.map(candidate => [
      candidate.itemId,
      candidate.retypes ? personIds(candidate.retypes.people) : null,
    ]),
  ])
  return JSON.stringify({ issue, changes, unplaced })
}
