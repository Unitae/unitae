import type { TransactionClient } from '~/shared/infra/db.server'

/** Who one event, repetition or kind is for, as the archive has it (2.36): one of the three, and those left of its audience. */
export type ArchivedAudience = {
  eventId?: number
  recurrenceRuleId?: number
  eventKindId?: number
  groups: number[]
  roles: number[]
  members: number[]
}

const NOT_FOR_EVERYONE = { OR: [{ restricted: true }, { audience: { some: {} } }] }

const SELECT = {
  id: true,
  audience: { select: { groupId: true, roleId: true, memberId: true }, orderBy: { id: 'asc' } },
} as const

type Audience = { groupId: number | null; roleId: number | null; memberId: number | null }[]

/** A line for each event, repetition and kind that is not for everyone, nobody left on it included. */
export async function exportAudiences(db: TransactionClient, congregationId: number): Promise<ArchivedAudience[]> {
  const where = { congregationId, ...NOT_FOR_EVERYONE }
  const orderBy = { id: 'asc' } as const
  const kinds = await db.eventTemplate.findMany({ where, select: SELECT, orderBy })
  const rules = await db.recurrenceRule.findMany({ where, select: SELECT, orderBy })
  const events = await db.event.findMany({ where, select: SELECT, orderBy })
  return [
    ...kinds.map(kind => ({ eventKindId: kind.id, ...audienceOf(kind.audience) })),
    ...rules.map(rule => ({ recurrenceRuleId: rule.id, ...audienceOf(rule.audience) })),
    ...events.map(event => ({ eventId: event.id, ...audienceOf(event.audience) })),
  ]
}

function audienceOf(rows: Audience) {
  return {
    groups: rows.flatMap(row => row.groupId ?? []),
    roles: rows.flatMap(row => row.roleId ?? []),
    members: rows.flatMap(row => row.memberId ?? []),
  }
}
