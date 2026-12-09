import type { Audience } from '~/features/events/model/audience'
import { FOR_EVERYONE } from '~/features/events/model/audience'

/** Whose audience: an event's, a repetition's, or a kind's default. */
export type AudienceHolder = { eventId: number } | { recurrenceRuleId: number } | { eventKindId: number }

export const ROWS = {
  restricted: true,
  audience: { select: { id: true, groupId: true, roleId: true, memberId: true }, orderBy: { id: 'asc' } },
} as const

export interface Stored {
  restricted: boolean
  audience: { id: number; groupId: number | null; roleId: number | null; memberId: number | null }[]
}

/** As stored: rows without their mark still restrict, private by mistake rather than public by mistake. */
export function audienceFrom(stored: {
  restricted: boolean
  audience: Pick<Stored['audience'][number], 'groupId' | 'roleId' | 'memberId'>[]
}): Audience {
  if (!stored.restricted && stored.audience.length === 0) return FOR_EVERYONE
  return {
    restricted: true,
    groups: stored.audience.flatMap(row => row.groupId ?? []),
    roles: stored.audience.flatMap(row => row.roleId ?? []),
    members: stored.audience.flatMap(row => row.memberId ?? []),
  }
}

export type Row = { groupId: number | null; roleId: number | null; memberId: number | null }

export const rowsOf = (audience: Audience): Row[] => {
  const row = { groupId: null, roleId: null, memberId: null }
  if (!audience.restricted) return []
  return [
    ...[...new Set(audience.groups)].map(groupId => ({ ...row, groupId })),
    ...[...new Set(audience.roles)].map(roleId => ({ ...row, roleId })),
    ...[...new Set(audience.members)].map(memberId => ({ ...row, memberId })),
  ]
}

export const keyOf = (row: Row) => `${row.groupId}:${row.roleId}:${row.memberId}`
