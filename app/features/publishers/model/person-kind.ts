// What someone is in the congregation. Not stored as such: the publisher flag and the baptism date say it together.
// A publisher without a baptism date counts as unbaptized everywhere, a date nobody recorded included.
export const PERSON_KINDS = ['student', 'unbaptized', 'baptized'] as const
export type PersonKind = (typeof PERSON_KINDS)[number]

export function personKindOf(person: { isPublisher: boolean; baptismDate: Date | null }): PersonKind {
  if (!person.isPublisher) return 'student'
  return person.baptismDate == null ? 'unbaptized' : 'baptized'
}

/**
 * The kinds the edit form offers someone of this kind. A baptized publisher is not offered student: whoever is no
 * longer one of Jehovah's Witnesses has left the congregation, and a baptism recorded by mistake is undone first. Switching between student and publisher takes the
 * right to change a publisher's status, which nobody has over their own record.
 */
export function personKindChoices(current: PersonKind, canSwitchStudent: boolean): readonly PersonKind[] {
  if (current === 'student') return canSwitchStudent ? PERSON_KINDS : ['student']
  return current === 'unbaptized' && canSwitchStudent ? PERSON_KINDS : ['unbaptized', 'baptized']
}

export type PersonKindRefusal = 'baptized-to-student' | 'appointed' | 'pioneer' | 'territory' | 'territory-paused'

interface StoredPerson {
  isPublisher: boolean
  baptismDate: Date | null
  isHelder: boolean
  isServant: boolean
  isAnointed: boolean
}

interface HeldByPerson {
  /** Any enrolment on record, those that ended included. */
  pioneerService: boolean
  /** What they still have to return. A paused one has to be resumed before it can be. */
  territory: 'out' | 'paused' | null
}

/**
 * Why the person on record may not become `next`, or null when they may. Only a change of kind is refused: an older
 * record that already breaks a rule can still be saved as it is. Appointments, being anointed and the pioneer service
 * belong to baptized publishers, and territories to publishers, so they are removed or returned first, knowingly,
 * never by the change of kind itself.
 */
export function personKindRefusal(stored: StoredPerson, next: PersonKind, has: HeldByPerson): PersonKindRefusal | null {
  const current = personKindOf(stored)
  if (next === current || next === 'baptized') return null
  if (current === 'baptized' && next === 'student') return 'baptized-to-student'
  if (stored.isHelder || stored.isServant || stored.isAnointed) return 'appointed'
  // A student becoming a publisher only gains rights.
  if (current === 'student') return null
  if (has.pioneerService) return 'pioneer'
  if (has.territory == null || next !== 'student') return null
  return has.territory === 'paused' ? 'territory-paused' : 'territory'
}
