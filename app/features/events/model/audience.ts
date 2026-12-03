/**
 * Who an event, a repetition's events or a kind's new events are for (spec D35, D62): everyone, or the groups, roles and
 * people listed, which add up. Restricted with nobody listed is an audience whose groups, roles and people are all gone:
 * it stays private (D80).
 */
export interface Audience {
  restricted: boolean
  groups: readonly number[]
  roles: readonly number[]
  members: readonly number[]
}

export const FOR_EVERYONE: Audience = { restricted: false, groups: [], roles: [], members: [] }

const LISTS = ['groups', 'roles', 'members'] as const

/** Whether it names nobody: what « Certains seulement » refuses when it is chosen. */
export const namesNobody = (audience: Audience): boolean => LISTS.every(list => audience[list].length === 0)

/** The same audience, whatever the order it lists them in. */
export function sameAudience(a: Audience, b: Audience): boolean {
  if (a.restricted !== b.restricted) return false
  if (!a.restricted) return true
  return LISTS.every(list => {
    const held = new Set(a[list])
    return held.size === new Set(b[list]).size && b[list].every(id => held.has(id))
  })
}

/** Why an audience is refused: its kind is counted for everyone (D80), it names nobody, or someone who is not there. */
export type AudienceRefusal = 'counted' | 'empty' | 'unknown'
