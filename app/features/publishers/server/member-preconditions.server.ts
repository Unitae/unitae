import * as m from '~/i18n/paraglide/messages'
import { requireNotLastAdmin } from '~/shared/auth/permissions.server'
import { ConflictError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { type PersonKind, type PersonKindRefusal, personKindOf, personKindRefusal } from '../model/person-kind'
import { GROUP_LISTING_SELECT, type GroupListing } from './group-listing.server'
import { MEMBER_IDENTITY_SELECT, type MemberIdentityFlags } from './member-identity'

// Precondition / lookup helpers shared by member.aggregate.ts. Extracted into a companion file to
// keep the aggregate under its file-size budget. Reads only (findFirst) — no mutations live here.

export async function _loadMemberIdentity(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
): Promise<MemberIdentityFlags & GroupListing> {
  const member = await db.member.findFirst({
    where: { id: memberId, congregationId },
    select: { ...MEMBER_IDENTITY_SELECT, ...GROUP_LISTING_SELECT },
  })
  if (!member) throw new NotFoundError('Member')
  return member
}

/** What a group lists of a member, to tell after an edit whether the groups listing them changed. */
export async function _loadGroupListing(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
): Promise<GroupListing> {
  const member = await db.member.findFirst({ where: { id: memberId, congregationId }, select: GROUP_LISTING_SELECT })
  if (!member) throw new NotFoundError('Member')
  return member
}

/** A member's group, and the group they oversee or assist if any. */
export async function _loadGroupMembership(db: TransactionClient, memberId: number, congregationId: number) {
  const member = await db.member.findFirst({
    where: { id: memberId, congregationId },
    select: {
      firstname: true,
      lastname: true,
      publisherGroupId: true,
      responsibleFor: { select: { id: true, name: true } },
      deputyFor: { select: { id: true, name: true } },
    },
  })
  if (!member) throw new NotFoundError('Member')
  return member
}

/**
 * A member's group membership, once it is clear they may go to `groupId` (a group, or none with `null`). A group's
 * overseer and deputy belong to the group they lead: taking them out of it throws a ConflictError whose message says
 * to change that group's leaders first. Staying in the group they are in is always allowed.
 */
export async function _checkGroupMove(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
  groupId: number | null,
) {
  const member = await _loadGroupMembership(db, memberId, congregationId)
  const led = member.responsibleFor ?? member.deputyFor
  if (member.publisherGroupId !== groupId && led && led.id !== groupId) {
    throw new ConflictError(m.groups_members_error_leads_group({ person: formatPersonName(member), name: led.name }))
  }
  return member
}

const mayLeadGroup = (member: Pick<MemberIdentityFlags, 'isMale' | 'isHelder' | 'isServant'>) =>
  member.isMale === true && (member.isHelder || member.isServant)

/**
 * A group is led by an elder or a ministerial servant (GROUP_LEADER_WHERE): refuses, with a ValidationError on
 * `nomination`, to take the last appointment from someone while a group still has them as its overseer or assistant.
 * Someone who already led without one (older data) stays editable.
 */
export function _checkLeaderAppointment(
  member: Pick<Awaited<ReturnType<typeof _loadGroupMembership>>, 'responsibleFor' | 'deputyFor'>,
  before: MemberIdentityFlags,
  next: Pick<MemberIdentityFlags, 'isMale' | 'isHelder' | 'isServant'>,
): void {
  const led = member.responsibleFor ?? member.deputyFor
  if (led && mayLeadGroup(before) && !mayLeadGroup(next)) {
    throw new ValidationError('nomination', m.publishers_form_nomination_error_leads_group({ name: led.name }))
  }
}

/** Someone cannot leave while they lead a group. The message names the group and says what to do first. */
export class LeadsGroupError extends ConflictError {
  constructor(groupName: string) {
    super(m.publishers_form_nomination_error_leads_group({ name: groupName }))
  }
}

/**
 * Checked before anything of a departure is written. Refuses a group's overseer or assistant (LeadsGroupError), and the
 * last administrator (LastAdminError): leaving takes the login's roles.
 */
export async function _requireMayLeave(
  db: TransactionClient,
  memberId: number,
  accountId: number | undefined,
  congregationId: number,
): Promise<void> {
  const member = await _loadGroupMembership(db, memberId, congregationId)
  const led = member.responsibleFor ?? member.deputyFor
  if (led) throw new LeadsGroupError(led.name)
  if (accountId != null) await requireNotLastAdmin(accountId, congregationId, db)
}

const KIND_REFUSAL: Record<PersonKindRefusal, () => string> = {
  'baptized-to-student': m.publishers_form_kind_error_baptized_student,
  appointed: m.publishers_form_kind_error_appointed,
  pioneer: m.publishers_form_kind_error_pioneer,
  territory: m.publishers_form_kind_error_territory,
  'territory-paused': m.publishers_form_kind_error_territory_paused,
}

/** Refuses, with a ValidationError on `kind` saying why, a change of kind the person's record does not allow. */
export async function _checkKindChange(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
  before: MemberIdentityFlags,
  next: PersonKind,
): Promise<void> {
  if (next === personKindOf(before) || next === 'baptized') return
  const enrolments = await db.pioneerEnrolment.count({ where: { memberId, congregationId } })
  // Paused ones included: a campaign gives them back to whoever holds them.
  const held = await db.attribution.findMany({
    where: { publisherId: memberId, congregationId, endDate: null },
    select: { pausedAt: true },
  })
  const paused = held.length > 0 && held.every(attribution => attribution.pausedAt != null)
  const refusal = personKindRefusal(before, next, {
    pioneerService: enrolments > 0,
    territory: paused ? 'paused' : held.length > 0 ? 'out' : null,
  })
  if (refusal != null) throw new ValidationError('kind', KIND_REFUSAL[refusal]())
}

/**
 * The form always posts a kind, so a page opened before someone else changed it would put the old one back. `opened` is
 * the kind the page showed when it was loaded.
 */
export async function requireKindUnchangedSince(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
  opened: PersonKind | undefined,
): Promise<void> {
  const now = await _loadMemberIdentity(db, memberId, congregationId)
  if (opened !== personKindOf(now)) throw new ValidationError('kind', m.publishers_form_kind_error_changed())
}

/** For someone without the right to change a publisher's status, over anyone or over themselves: refuses to change it. */
export async function requireSamePublisherStatus(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
  isPublisher: boolean,
): Promise<void> {
  const before = await _loadMemberIdentity(db, memberId, congregationId)
  if (before.isPublisher !== isPublisher) throw new ValidationError('kind', m.publishers_form_kind_note_rights())
}

// PublisherGroup.responsibleId is a required unique FK — we cannot null it. An admin who anonymizes
// someone reassigns the group's responsibility first, otherwise the group would retain an inbound
// pointer to the scrubbed row. The retention sweep does not wait for that: see `anonymize`.
export async function _ensureMemberIsNotGroupResponsible(db: TransactionClient, memberId: number): Promise<void> {
  const group = await db.publisherGroup.findFirst({
    where: { responsibleId: memberId },
    select: { id: true, name: true },
  })
  if (group) {
    throw new ConflictError(
      `Cannot anonymize a group responsible — reassign "${group.name}" (group #${group.id}) first`,
    )
  }
}
