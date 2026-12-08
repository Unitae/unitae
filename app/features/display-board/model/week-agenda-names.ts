import { type BoardPerson, formatBoardPersonName } from '~/features/display-board/model/board-roster'
import { formatGroupName } from '~/shared/utils/format-group-name'

// How the « Agenda hebdomadaire » writes who holds a task: « Prénom N. » for a person, the group in capitals, a text as
// written. Two people with the same first name and initial both print in full, so that neither reads as the other.

/** Who holds a task: a person, a publisher group or a free text, as the repetition stores it. */
export type WeekHolder =
  | { kind: 'person'; person: BoardPerson }
  | { kind: 'group'; name: string }
  | { kind: 'text'; text: string }

/** A task's holder as the cell prints it: its label (null when the cell has one task) and the name, null for an open task. */
export interface WeekHolderLine {
  label: string | null
  name: string | null
  /** The person who holds the task, for the search of the reader; null for a group, a text or an open task. */
  person: BoardPerson | null
}

/** The initial of a name, upper case; '' for a blank name. */
function initialOf(name: string): string {
  return name.trim().charAt(0).toLocaleUpperCase()
}

/** Two people share a key when their first name and last-name initial match; a person without both names has none. */
function namesakeKeyOf(person: BoardPerson): string | null {
  const first = person.firstname?.trim() ?? ''
  const last = person.lastname?.trim() ?? ''
  if (first === '' || last === '' || person.anonymizedAt != null) return null
  return `${first.toLocaleLowerCase()}|${initialOf(last)}`
}

/** The ids of the people who share a first name and initial with another person of the same document: they print in full. */
export function namesakesOf(holders: (WeekHolder | null)[]): Set<number> {
  const idsByKey = new Map<string, Set<number>>()
  for (const holder of holders) {
    if (holder?.kind !== 'person') continue
    const key = namesakeKeyOf(holder.person)
    if (key == null) continue
    const ids = idsByKey.get(key) ?? new Set<number>()
    ids.add(holder.person.id)
    idsByKey.set(key, ids)
  }
  const full = new Set<number>()
  for (const ids of idsByKey.values()) {
    if (ids.size > 1) for (const id of ids) full.add(id)
  }
  return full
}

/** « Prénom N. », or the full « Prénom NOM » for a namesake, an anonymized member and a person with one name only. */
export function shortPersonName(person: BoardPerson, printInFull: boolean): string {
  const name = formatBoardPersonName(person)
  if (name.kind !== 'named' || printInFull || !person.firstname || !person.lastname) return name.plain
  return `${person.firstname.trim()} ${initialOf(person.lastname)}.`
}

/** A holder's name as printed; null for an open task. */
export function holderName(holder: WeekHolder | null, namesakes: Set<number>): string | null {
  if (holder == null) return null
  switch (holder.kind) {
    case 'person':
      return shortPersonName(holder.person, namesakes.has(holder.person.id))
    case 'group':
      return formatGroupName(holder.name)
    case 'text':
      return holder.text
  }
}

/** The names of a cell's tasks: alone when there is one task, else one line per task with its label. */
export function holderLines(
  tasks: { label: string; holder: WeekHolder | null }[],
  namesakes: Set<number>,
): WeekHolderLine[] {
  const single = tasks.length === 1
  return tasks.map(task => ({
    label: single ? null : task.label,
    name: holderName(task.holder, namesakes),
    person: task.holder?.kind === 'person' ? task.holder.person : null,
  }))
}
