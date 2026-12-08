import { type BoardPerson, formatBoardPersonName } from '~/features/display-board/model/board-roster'

// How a person's name reads in a table cell: « Prénom N. » (first name and the initial of the last name). Two people
// with the same first name and initial read in full, both, so no cell can be taken for the other.

export type TableNamePerson = Omit<BoardPerson, 'id'> & { memberId: number | null }

function initialOf(lastname: string): string {
  const first = lastname.trim().charAt(0)
  return first === '' ? '' : first.toLocaleUpperCase('fr')
}

/** The key two people share when they read alike: first name and initial, case-insensitive. */
function shortKey(person: TableNamePerson): string | null {
  const firstname = person.firstname?.trim() ?? ''
  const initial = initialOf(person.lastname ?? '')
  if (firstname === '' || initial === '') return null
  return `${firstname.toLocaleLowerCase('fr')}\u0000${initial}`
}

/** The people sharing a first name and an initial with another, by member (or name when no member). */
function namesakeKeys(persons: TableNamePerson[]): Set<string> {
  const people = new Map<string, Set<string>>()
  for (const person of persons) {
    const key = shortKey(person)
    if (key == null || person.anonymizedAt != null) continue
    const identity = person.memberId != null ? `m${person.memberId}` : `n${person.firstname}\u0000${person.lastname}`
    const same = people.get(key) ?? new Set<string>()
    same.add(identity)
    people.set(key, same)
  }
  const shared = new Set<string>()
  for (const [key, identities] of people) {
    if (identities.size > 1) for (const identity of identities) shared.add(`${key}\u0001${identity}`)
  }
  return shared
}

/** A person's identity in a table: the member, or the name when the duty names no member. */
function identityOf(person: TableNamePerson): string {
  return person.memberId != null ? `m${person.memberId}` : `n${person.firstname}\u0000${person.lastname}`
}

/**
 * The text of every person in `persons`, keyed by identity: « Prénom N. », or « Prénom NOM » for a namesake. An
 * anonymized person and a person with no name read as the board reads them.
 */
export function tableNameTexts(persons: TableNamePerson[]): Map<string, string> {
  const shared = namesakeKeys(persons)
  const texts = new Map<string, string>()
  for (const person of persons) {
    const identity = identityOf(person)
    if (texts.has(identity)) continue
    texts.set(identity, shortName(person, shared))
  }
  return texts
}

function shortName(person: TableNamePerson, shared: Set<string>): string {
  const full = formatBoardPersonName(person)
  if (full.kind !== 'named') return full.plain
  const key = shortKey(person)
  if (key == null) return full.plain
  if (shared.has(`${key}\u0001${identityOf(person)}`)) return full.plain
  return `${person.firstname?.trim()} ${initialOf(person.lastname ?? '')}.`
}
