import type { RoleOption } from '~/shared/types/role'
import { type Audience, FOR_EVERYONE, namesNobody } from './audience'

// « Pour qui » in a form (spec D81): one field, so that it is one change, never four. « everyone », or the groups, roles
// and people chosen, as JSON.

export const AUDIENCE_FIELD = 'audience'

/** What « Pour qui » offers, named on the page in the reader's language (audienceChoices). */
export interface AudienceChoices {
  groups: { id: number; name: string }[]
  roles: RoleOption[]
  people: { id: number; firstname: string | null; lastname: string | null }[]
}

const EVERYONE = 'everyone'
const LISTS = ['groups', 'roles', 'members'] as const

const sorted = (ids: readonly number[]) => [...new Set(ids)].sort((a, b) => a - b)

/** The field's value: the same choice always reads the same, whatever its order. Rows without their mark restrict. */
export function audienceFieldValue(audience: Audience): string {
  if (!audience.restricted && namesNobody(audience)) return EVERYONE
  return JSON.stringify({
    groups: sorted(audience.groups),
    roles: sorted(audience.roles),
    members: sorted(audience.members),
  })
}

/**
 * What the form says of « Pour qui »: nothing when it does not carry the field, or carries a value it cannot read (the
 * audience then stays as it is). Whether the ids are the congregation's is the save's to check (audienceRefusal).
 */
export function readAudienceField(formData: FormData): Audience | undefined {
  const raw = formData.get(AUDIENCE_FIELD)
  if (typeof raw !== 'string') return undefined
  if (raw === EVERYONE) return FOR_EVERYONE
  let read: unknown
  try {
    read = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof read !== 'object' || read == null || Array.isArray(read)) return undefined
  const lists = read as Record<string, unknown>
  const idsOf = (list: (typeof LISTS)[number]) => {
    const value = lists[list]
    return Array.isArray(value)
      ? sorted(value.filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0))
      : []
  }
  return { restricted: true, groups: idsOf('groups'), roles: idsOf('roles'), members: idsOf('members') }
}
