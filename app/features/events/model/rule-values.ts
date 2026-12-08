import { z } from 'zod'
import { ASSIGNEE_TEXT_MAX, cleanAssigneeText } from '~/features/events/model/assignee-text'
import type { DutyHolderKinds, GivenHolder, HolderColumns } from '~/features/events/model/duty-holder'
import { isRotation, type RuleEntry, readRotation, storeRotation, valueOn } from '~/features/events/model/rule-rotation'

/**
 * What a repetition holds for its events: its answers to its kind's questions, by question id, and who holds each of
 * its kind's in-form duties, by the duty's template item id. Stored as JSON on the repetition
 * (`RecurrenceRule.fieldValues`, `assignees`); a person, like an event's answer, is a member id. An entry is one value
 * (« Toujours ») or a rotation through a list (« À tour de rôle », see rule-rotation.ts).
 */
export interface RuleAnswer {
  value: string
  memberId: number | null
}

/** The repetition's answers as they are held: one entry per question, a value or a rotation. */
export type RuleAnswers = Record<number, RuleEntry<RuleAnswer>>

/** The answers of one day: what each event of the repetition holds, one value per question. */
export type ResolvedAnswers = Record<number, RuleAnswer>

/** Who holds a duty a repetition names: a person, a publisher group or a free text, as the duty allows. */
export type RuleHolder = Exclude<GivenHolder, { kind: 'none' }>

/** The repetition's duties as they are held: one entry per template item, a holder or a rotation of holders. */
export type RuleAssignees = Record<number, RuleEntry<RuleHolder>>

/** The duties of one day: who holds each, by template item id. */
export type ResolvedAssignees = Record<number, RuleHolder>

/**
 * A holder as it is stored: a person as the bare member id (as the repetitions always stored it), a group as `{ group }`,
 * a text as `{ text }`. Read back by `readRuleHolder`, which accepts exactly these.
 */
export type StoredRuleHolder = number | { group: number } | { text: string }

const isId = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0

const entries = (stored: unknown): [number, unknown][] =>
  stored != null && typeof stored === 'object' && !Array.isArray(stored)
    ? Object.entries(stored).flatMap(([key, value]) => {
        const id = Number(key)
        return isId(id) ? [[id, value] as [number, unknown]] : []
      })
    : []

/** One stored answer, read; null for anything that is not an answer. */
function readAnswer(raw: unknown): RuleAnswer | null {
  if (raw == null || typeof raw !== 'object') return null
  const { value, memberId } = raw as { value?: unknown; memberId?: unknown }
  const member = isId(memberId) ? memberId : null
  if (typeof value !== 'string' && member == null) return null
  return { value: typeof value === 'string' ? value : '', memberId: member }
}

/** A repetition's stored answers, read defensively: anything not an answer (a restored or hand-edited row) is left out. */
export function readRuleAnswers(stored: unknown): RuleAnswers {
  const answers: RuleAnswers = {}
  for (const [fieldId, raw] of entries(stored)) {
    if (isRotationStored(raw)) {
      const rotation = readRotation(raw, readAnswer)
      if (rotation != null) answers[fieldId] = rotation
      continue
    }
    const answer = readAnswer(raw)
    if (answer != null) answers[fieldId] = answer
  }
  return answers
}

/** Whether a stored value is a rotation (a list of turns), as opposed to one value. */
function isRotationStored(raw: unknown): boolean {
  return raw != null && typeof raw === 'object' && !Array.isArray(raw) && 'turns' in raw
}

/** The stored form of the answers: one value each, a rotation's turns stored as they are. */
export function storedRuleAnswers(answers: RuleAnswers): Record<number, unknown> {
  return Object.fromEntries(
    Object.entries(answers).map(([fieldId, entry]) => [
      fieldId,
      isRotation(entry) ? storeRotation(entry, answer => ({ value: answer.value, memberId: answer.memberId })) : entry,
    ]),
  )
}

const POSITIVE_ID = z.number().int().positive()

const STORED_HOLDER = z.union([
  POSITIVE_ID,
  z.strictObject({ group: POSITIVE_ID }),
  z.strictObject({ text: z.string() }),
])

/** One stored holder, read; null for anything else, a text left blank or longer than a duty takes included. */
export function readRuleHolder(stored: unknown): RuleHolder | null {
  const parsed = STORED_HOLDER.safeParse(stored)
  if (!parsed.success) return null
  const value = parsed.data
  if (typeof value === 'number') return { kind: 'person', id: value }
  if ('group' in value) return { kind: 'group', id: value.group }
  const text = cleanAssigneeText(value.text)
  return text == null || text.length > ASSIGNEE_TEXT_MAX ? null : { kind: 'text', text }
}

/**
 * A repetition's stored in-form assignees, read defensively: a slot naming no holder, or one not valid, is left out; a
 * rotation keeps the position of a turn it cannot read as an empty turn.
 */
export function readRuleAssignees(stored: unknown): RuleAssignees {
  const assignees: RuleAssignees = {}
  for (const [templateItemId, raw] of entries(stored)) {
    if (isRotationStored(raw)) {
      const rotation = readRotation(raw, readRuleHolder)
      if (rotation != null) assignees[templateItemId] = rotation
      continue
    }
    const holder = readRuleHolder(raw)
    if (holder != null) assignees[templateItemId] = holder
  }
  return assignees
}

/** A holder as the repetition stores it (see `StoredRuleHolder`). */
export function storedRuleHolder(holder: RuleHolder): StoredRuleHolder {
  if (holder.kind === 'person') return holder.id
  return holder.kind === 'group' ? { group: holder.id } : { text: holder.text }
}

/** The in-form assignees as the repetition stores them, by template item id. */
export function storedRuleAssignees(assignees: RuleAssignees): Record<number, unknown> {
  return Object.fromEntries(
    Object.entries(assignees).map(([templateItemId, entry]) => [
      templateItemId,
      isRotation(entry) ? storeRotation(entry, storedRuleHolder) : storedRuleHolder(entry),
    ]),
  )
}

/** The duties of one day: who holds each, from the entries (a rotation's turn of that week); nobody is left out. */
export function assigneesOn(assignees: RuleAssignees, day: string): ResolvedAssignees {
  const resolved: ResolvedAssignees = {}
  for (const [templateItemId, entry] of Object.entries(assignees)) {
    const holder = valueOn(entry, day)
    if (holder != null) resolved[Number(templateItemId)] = holder
  }
  return resolved
}

/** The answers of one day: each question's value, a rotation's turn of that week. */
export function answersOn(answers: RuleAnswers, day: string): ResolvedAnswers {
  const resolved: ResolvedAnswers = {}
  for (const [fieldId, entry] of Object.entries(answers)) {
    const answer = valueOn(entry, day)
    if (answer != null) resolved[Number(fieldId)] = answer
  }
  return resolved
}

/** Every holder a duty entry can give, whichever its turn: a rotation's turns, or the one value. */
export function holdersOf(assignees: RuleAssignees): RuleHolder[] {
  return Object.values(assignees).flatMap(entry =>
    isRotation(entry) ? entry.turns.flatMap(turn => (turn == null ? [] : [turn])) : [entry],
  )
}

/** Every answer an answer entry can give, whichever its turn. */
export function answersIn(answers: RuleAnswers): RuleAnswer[] {
  return Object.values(answers).flatMap(entry =>
    isRotation(entry) ? entry.turns.flatMap(turn => (turn == null ? [] : [turn])) : [entry],
  )
}

/** A duty's holder as the repetition reads it, from the values a form posted (none for no one). Null for one it cannot have. */
export function ruleHolderOf(given: GivenHolder): RuleHolder | null {
  switch (given.kind) {
    case 'none':
      return null
    case 'person':
      return given.id > 0 ? { kind: 'person', id: given.id } : null
    case 'group':
      return given.id > 0 ? { kind: 'group', id: given.id } : null
    case 'text': {
      const text = cleanAssigneeText(given.text)
      return text == null || text.length > ASSIGNEE_TEXT_MAX ? null : { kind: 'text', text }
    }
  }
}

/** The holder an event's duty (an item) holds, by its three columns; null for nobody. */
export function holderOfColumns(item: HolderColumns): RuleHolder | null {
  if (item.assigneeId != null) return { kind: 'person', id: item.assigneeId }
  if (item.assigneeGroupId != null) return { kind: 'group', id: item.assigneeGroupId }
  return item.assigneeText == null ? null : { kind: 'text', text: item.assigneeText }
}

/** Whether two holders are the same: the same person, group or text; nobody (null or absent) is nobody. */
export function sameHolder(a: RuleHolder | null | undefined, b: RuleHolder | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null
  switch (a.kind) {
    case 'person':
      return b.kind === 'person' && a.id === b.id
    case 'group':
      return b.kind === 'group' && a.id === b.id
    case 'text':
      return b.kind === 'text' && a.text === b.text
  }
}

/** The person a holder names, if it names one: a repetition's people are what the day's schedules show. */
export function personOf(holder: RuleHolder | null | undefined): number | null {
  return holder?.kind === 'person' ? holder.id : null
}

/** Whether a holder is one its duty may take, by what the duty allows; the people and groups that exist are checked apart. */
export function isHolderAllowed(holder: RuleHolder, kinds: DutyHolderKinds): boolean {
  if (holder.kind === 'person') return true
  return holder.kind === 'group' ? kinds.allowsGroup : kinds.allowsText
}
