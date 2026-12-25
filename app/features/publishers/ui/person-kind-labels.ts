import type { PersonKind } from '~/features/publishers/model/person-kind'
import * as m from '~/i18n/paraglide/messages'

// Read when shown, never on import: the feature's public surface carries this file everywhere it goes.
const FULL: Record<PersonKind, () => string> = {
  student: () => m.publishers_kind_student(),
  unbaptized: () => m.publishers_kind_unbaptized(),
  baptized: () => m.publishers_kind_baptized(),
}

const DESCRIPTION: Record<PersonKind, () => string> = {
  student: () => m.publishers_kind_student_description(),
  unbaptized: () => m.publishers_kind_unbaptized_description(),
  baptized: () => m.publishers_kind_baptized_description(),
}

export const personKindLabel = (kind: PersonKind) => FULL[kind]()
export const personKindDescription = (kind: PersonKind) => DESCRIPTION[kind]()

/** The tag beside a name: nothing for a baptized publisher, the usual case. */
export function personKindTag(kind: PersonKind, isMale: boolean | null): string | null {
  if (kind === 'baptized') return null
  if (kind === 'student') return m.publishers_kind_student_tag()
  return isMale === false ? m.publishers_kind_unbaptized_tag_f() : m.publishers_kind_unbaptized_tag()
}
