import { AuditAction } from '~/shared/domain/audit.server'
import { arrivalOnReturn } from '../model/arrival'

// What each lifecycle change writes, for member.aggregate's setLifecycle. Kept beside the aggregate to hold it under
// its file-size budget, like member-identity.ts.
export type LifecycleState = 'left' | 'returned' | 'active' | 'inactive'

export const LIFECYCLE_MUTATION: Readonly<
  Record<LifecycleState, { field: 'leftAt' | 'inactiveAt'; setNull: boolean; action: AuditAction; syncsRoles: boolean }>
> = {
  left: { field: 'leftAt', setNull: false, action: AuditAction.MemberLeft, syncsRoles: true },
  returned: { field: 'leftAt', setNull: true, action: AuditAction.MemberReturned, syncsRoles: true },
  inactive: { field: 'inactiveAt', setNull: false, action: AuditAction.PublisherInactivated, syncsRoles: false },
  active: { field: 'inactiveAt', setNull: true, action: AuditAction.PublisherReactivated, syncsRoles: false },
}

// Back after more than a year away: welcomed like a new arrival, from the return date.
export function arrivalUpdate(state: LifecycleState, leftAt: Date | null, at: Date | undefined) {
  const arrivedAt = state === 'returned' ? arrivalOnReturn(leftAt, at ?? new Date()) : null
  return arrivedAt ? { arrivedAt } : {}
}
