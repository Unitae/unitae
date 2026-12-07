import type { Audience } from '~/features/events/model/audience'
import type { AudienceChoices } from '~/features/events/model/audience-form'
import { SERVICE_COMMITTEE_KEY, SYSTEM_ROLE_KEYS } from '~/shared/domain/built-in-roles.server'
import { listRoles } from '~/shared/domain/roles.server'
import type { TransactionClient } from '~/shared/infra/db.server'

export type { AudienceChoices }

// Roles no account holds as such: the access one, and the committee, whose members derive from its posts.
const NOBODY_HOLDS: readonly string[] = [...SYSTEM_ROLE_KEYS, SERVICE_COMMITTEE_KEY]

/**
 * The congregation's groups, the roles a reader can hold (those an event's audience matches), and its people still with
 * it, with whoever `current` names who has left meanwhile: saving « Pour qui » again keeps them.
 */
export async function audienceChoices(
  db: TransactionClient,
  congregationId: number,
  current?: Audience,
): Promise<AudienceChoices> {
  const named = current?.members ?? []
  // One query at a time: the transaction client runs one query at a time.
  const groups = await db.publisherGroup.findMany({
    where: { congregationId },
    select: { id: true, name: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  })
  const roles = await listRoles(db, congregationId)
  const people = await db.member.findMany({
    where: { congregationId, OR: [{ leftAt: null }, { id: { in: [...named] } }] },
    select: { id: true, firstname: true, lastname: true },
    orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }, { id: 'asc' }],
  })
  return {
    groups,
    roles: roles
      .filter(role => !NOBODY_HOLDS.includes(role.key))
      .map(({ id, key, name, isBuiltIn }) => ({ id, key, name, isBuiltIn })),
    people,
  }
}
