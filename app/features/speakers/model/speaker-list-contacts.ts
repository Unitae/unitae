import type { SpeakerCongregationContacts } from './speaker-list.type'
import { cellsOf, cleanName, isHeader, isPersonName, partsOf } from './speaker-list-line'

// The two contacts a list gives, read from a role heading: on its line after a colon, or around it — the name above
// (a signature) or below, the phone and e-mail below — in the heading's own column when two contacts stand side by
// side. Pure; the lines it reads are marked so no speaker is made of them.

type Role = 'responsible' | 'coordinator'

const LEADING_MARKS = /^[^\p{L}]+/u
/** Checked first: « Coordinateur (du programme des) discours publics » is the public talk coordinator. */
const RESPONSIBLE =
  /^(?:(?:responsable|pr[ée]pos[ée]|coordinat\w*)\s+(?:(?:au|du|des|de la)\s+)?(?:programme\s+(?:des\s+)?)?discours|programmation\s+des\s+discours|public\s+talks?)/i
const COORDINATOR = /^coordinat\w*/i
const FOLLOWING_LINES = 5

interface Draft {
  role: Role
  column: number
  name: string
  phone: string
  email: string
}

function roleOf(cell: string): Role | null {
  const text = cell.replace(LEADING_MARKS, '')
  if (RESPONSIBLE.test(text)) return 'responsible'
  if (COORDINATOR.test(text)) return 'coordinator'
  return null
}

export const isRoleLine = (line: string) => cellsOf(line).some(cell => roleOf(cell) != null)

/** What a cell gives a contact: its name when it is one, its first phone and e-mail. Whether it gave anything. */
function fill(draft: Draft, cell: string): boolean {
  const parts = partsOf(cell)
  const details = parts.phones.length > 0 || parts.emails.length > 0
  if (draft.name === '' && !details) {
    const name = cleanName(cell)
    if (!isPersonName(name)) return false
    draft.name = name
    return true
  }
  // « Rémi DUVAL  •  06 11 22 33 01 »: the name before the phone.
  if (draft.name === '' && isPersonName(parts.name)) draft.name = parts.name
  if (draft.phone === '') draft.phone = parts.phones[0] ?? ''
  if (draft.email === '') draft.email = parts.emails[0] ?? ''
  return details
}

/** On the heading's own line, after its colon: « Coordinateur : Alain BRUNET · 06 … · alain@… ». */
function fillAfterColon(draft: Draft, cell: string) {
  const colon = cell.indexOf(':')
  if (colon === -1) return
  const after = cell.slice(colon + 1)
  const parts = partsOf(after)
  draft.name = parts.name
  draft.phone = parts.phones[0] ?? ''
  draft.email = parts.emails[0] ?? ''
}

/** A signature: the names on the line above, when it gives nothing else, in the heading's columns. */
function fillFromAbove(drafts: Draft[], above: string | undefined, columns: number) {
  if (above == null) return
  const cells = cellsOf(above)
  const details = partsOf(above)
  if (cells.length !== columns || details.phones.length > 0 || details.emails.length > 0 || details.talks.length > 0)
    return
  for (const draft of drafts) {
    const name = cleanName(cells[draft.column] ?? '')
    if (draft.name === '' && isPersonName(name)) draft.name = name
  }
}

const complete = (drafts: Draft[]) => drafts.every(draft => draft.name && draft.phone && draft.email)

/** The lines under the heading, in its columns, until one gives none of the contacts anything. */
function fillFromBelow(drafts: Draft[], lines: string[], at: number, columns: number, consumed: Set<number>) {
  for (let index = at + 1; index < lines.length && index <= at + FOLLOWING_LINES; index += 1) {
    const line = lines[index] ?? ''
    if (complete(drafts) || isRoleLine(line) || isHeader(line, partsOf(line))) return
    const cells = cellsOf(line)
    const aligned = cells.length === columns ? cells : columns === 1 ? [line] : null
    if (aligned == null) return
    const gave = drafts.map(draft => fill(draft, aligned[draft.column] ?? ''))
    if (!gave.some(Boolean)) return
    consumed.add(index)
  }
}

/**
 * Reads the contacts a role heading at `at` introduces into `contacts`, marking the lines used in `consumed`.
 * Returns false when the line is no role heading.
 */
export function readContactBlock(
  lines: string[],
  at: number,
  consumed: Set<number>,
  contacts: Partial<SpeakerCongregationContacts>,
): boolean {
  const cells = cellsOf(lines[at] ?? '')
  const drafts = cells.flatMap((cell, column): Draft[] => {
    const role = roleOf(cell)
    return role ? [{ role, column, name: '', phone: '', email: '' }] : []
  })
  if (drafts.length === 0) return false
  for (const draft of drafts) fillAfterColon(draft, cells[draft.column] ?? '')
  if (drafts.some(draft => draft.name === '') && !consumed.has(at - 1))
    fillFromAbove(drafts, lines[at - 1], cells.length)
  fillFromBelow(drafts, lines, at, cells.length, consumed)
  consumed.add(at)
  for (const draft of drafts) {
    // A contact without a name (drawn, cut off) changes nothing: its phone or e-mail alone would land on whoever holds
    // the role today.
    if (draft.name === '') continue
    contacts[`${draft.role}Name`] = draft.name
    contacts[`${draft.role}Phone`] = draft.phone
    contacts[`${draft.role}Email`] = draft.email
  }
  return true
}
