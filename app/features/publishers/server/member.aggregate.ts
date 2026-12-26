import { AuditAction, audit } from '~/shared/domain/audit.server'
import { syncBuiltInRoleAssignments } from '~/shared/domain/built-in-roles.server'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import { LimitService } from '~/shared/domain/limits.server'
import { takeGivenRolesOfRecord } from '~/shared/domain/role-assignments.server'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { MemberId } from '~/shared/types/branded'
import { stripDiacritics } from '~/shared/utils/strip-diacritics'
import { personKindOf } from '../model/person-kind'
import { purgeEmergencyContacts } from './emergency-info.aggregate'
import { touchGroupOfNewMember, touchGroupsListing, touchGroupsOnListingChange } from './group-listing.server'
import {
  type CreateDirectParams,
  haveIdentityFlagsChanged,
  type MemberFormFields,
  memberDataFromForm,
} from './member-identity'
import { arrivalUpdate, LIFECYCLE_MUTATION, type LifecycleState } from './member-lifecycle'
import {
  _checkGroupMove,
  _checkKindChange,
  _checkLeaderAppointment,
  _ensureMemberIsNotGroupResponsible,
  _loadGroupListing,
  _loadMemberIdentity,
  _requireMayLeave,
} from './member-preconditions.server'

export type { CreateDirectParams }

export type CreateMemberParams = MemberFormFields & {
  congregationId: number
  actorId: number
}

// `email` is the Member's contact email, NOT a login — a login is provisioned
// separately via `linkAccountToMember`.
export async function createMember(db: TransactionClient, congregation: CongregationInfo, params: CreateMemberParams) {
  const limits = new LimitService(db, congregation)
  await limits.errorIfWouldGoOverLimit('members')

  const member = await db.member.create({
    data: { isPublisher: true, ...memberDataFromForm(params), congregationId: params.congregationId },
  })
  await touchGroupOfNewMember(db, params.congregationId, member)

  await syncBuiltInRoleAssignments(db, member.id, params.congregationId, params.actorId)

  audit({
    action: AuditAction.PublisherCreated,
    congregationId: params.congregationId,
    actorId: params.actorId,
    entityType: 'Member',
    entityId: member.id,
  })

  return member
}

export async function createDirect(
  db: TransactionClient,
  congregationId: number,
  actorId: number,
  params: CreateDirectParams,
) {
  const member = await db.member.create({
    data: {
      ...params,
      firstnameNormalized: stripDiacritics(params.firstname),
      lastnameNormalized: stripDiacritics(params.lastname),
      congregationId,
    },
  })
  await touchGroupOfNewMember(db, congregationId, member)
  await syncBuiltInRoleAssignments(db, member.id, congregationId, actorId)
  return member
}

export type UpdateIdentityParams = MemberFormFields

// `email` here is the Member's contact email — the login email lives on
// UserAccount and is managed via the link-login flow, not here.
export async function updateIdentity(
  db: TransactionClient,
  id: number,
  congregationId: number,
  actorId: number,
  params: UpdateIdentityParams,
) {
  const before = await _loadMemberIdentity(db, id, congregationId)
  const data = memberDataFromForm(params)
  // The form may not take a group's overseer or deputy out of the group they lead, as setGroup refuses.
  const membership = await _checkGroupMove(db, id, congregationId, data.publisherGroupId)
  const isPublisher = data.isPublisher ?? before.isPublisher
  await _checkKindChange(db, id, congregationId, before, personKindOf({ isPublisher, baptismDate: data.baptismDate }))
  _checkLeaderAppointment(membership, before, data)

  // No `select:` here — `haveIdentityFlagsChanged` below diffs `before` against
  // this row's identity fields. Adding a `select` that omits any of the 8
  // fields in MEMBER_IDENTITY_SELECT would silently break the diff (every
  // omitted field reads as `undefined !== value`, always forcing a sync).
  const member = await db.member.update({
    // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
    where: { id_congregationId: { id, congregationId } },
    // Reports are expected from the month a student becomes a publisher.
    data: { ...data, ...(isPublisher && !before.isPublisher && { publisherSince: new Date() }) },
  })
  await touchGroupsOnListingChange(db, congregationId, id, before, member)

  if (haveIdentityFlagsChanged(before, member)) {
    await syncBuiltInRoleAssignments(db, id, congregationId, actorId)
  }

  audit({
    action: AuditAction.PublisherUpdated,
    congregationId,
    actorId,
    entityType: 'Member',
    entityId: id,
  })

  if (isPublisher !== before.isPublisher) {
    audit({
      action: AuditAction.PublisherStatusChanged,
      congregationId,
      actorId,
      entityType: 'Member',
      entityId: id,
      metadata: { isPublisher },
    })
  }

  return member
}

export async function setLifecycle(
  db: TransactionClient,
  memberId: MemberId,
  congregationId: number,
  actorId: number,
  state: LifecycleState,
  trigger?: string,
  at?: Date,
) {
  const spec = LIFECYCLE_MUTATION[state]
  // Full row (no select) so the idempotent early-return below has the same
  // shape as the mutating path — callers reading e.g. `member.leftAt` on the
  // no-op branch must get a real value, not undefined.
  const current = await db.member.findFirst({
    where: { id: memberId, congregationId },
    include: state === 'left' ? { account: { select: { id: true } } } : undefined,
  })
  if (!current) throw new NotFoundError('Member')

  const currentValue = current[spec.field]
  if (spec.setNull ? currentValue == null : currentValue != null) return current
  const account = (current as { account?: { id: number } | null }).account
  if (state === 'left') await _requireMayLeave(db, memberId, account?.id, congregationId)

  const updated = await db.member.update({
    // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
    where: { id_congregationId: { id: memberId, congregationId } },
    data: { [spec.field]: spec.setNull ? null : (at ?? new Date()), ...arrivalUpdate(state, current.leftAt, at) },
  })
  await touchGroupsOnListingChange(db, congregationId, memberId, current, updated)

  if (spec.syncsRoles) await syncBuiltInRoleAssignments(db, memberId, congregationId, actorId)

  // Leaving means losing the roles given by hand, on the record and on the login (identity roles fell with the sync).
  if (state === 'left') {
    await takeGivenRolesOfRecord(db, memberId, congregationId)
    if (account) await db.userRoleAssignment.deleteMany({ where: { userId: account.id, congregationId } })
  }

  audit({
    action: spec.action,
    congregationId,
    actorId,
    entityType: 'Member',
    entityId: memberId,
    ...(trigger != null || !spec.syncsRoles ? { metadata: { trigger: trigger ?? 'manual' } } : {}),
  })

  return updated
}

export async function updateAccountName(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
  actorId: number,
  firstname: string,
  lastname: string,
) {
  const before = await _loadGroupListing(db, memberId, congregationId)
  const member = await db.member.update({
    // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
    where: { id_congregationId: { id: memberId, congregationId } },
    data: {
      firstname,
      lastname,
      firstnameNormalized: stripDiacritics(firstname),
      lastnameNormalized: stripDiacritics(lastname),
    },
  })
  await touchGroupsOnListingChange(db, congregationId, memberId, before, member)

  await syncBuiltInRoleAssignments(db, memberId, congregationId, actorId)

  return member
}

/**
 * Puts a member in a field service group, or in none with `null`. A group's overseer and deputy
 * belong to the group they lead, so this refuses to take them out of it: their group's leaders have
 * to change first. Throws a ConflictError whose message says so.
 */
export async function setGroup(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
  groupId: number | null,
  actorId: number,
): Promise<void> {
  const member = await _checkGroupMove(db, memberId, congregationId, groupId)
  if (member.publisherGroupId === groupId) return

  await db.member.update({
    // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
    where: { id_congregationId: { id: memberId, congregationId } },
    data: { publisherGroupId: groupId },
  })
  await touchGroupsListing(db, congregationId, memberId, [member.publisherGroupId, groupId])

  audit({
    action: AuditAction.PublisherGroupMembershipChanged,
    congregationId,
    actorId,
    entityType: 'Member',
    entityId: memberId,
    metadata: { from: member.publisherGroupId, to: groupId },
  })
}

/** Records the latest pastoral visit, or clears it with `null`. Throws NotFoundError outside the congregation. */
export async function setLastPastoralVisit(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
  visitedOn: Date | null,
  actorId: number,
): Promise<void> {
  const found = await db.member.findFirst({ where: { id: memberId, congregationId }, select: { id: true } })
  if (!found) throw new NotFoundError('Member')
  // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
  const where = { id_congregationId: { id: memberId, congregationId } }
  await db.member.update({ where, data: { lastPastoralVisitAt: visitedOn } })
  audit({
    action: AuditAction.PastoralVisitRecorded,
    congregationId,
    actorId,
    entityType: 'Member',
    entityId: memberId,
    metadata: { cleared: visitedOn === null },
  })
}

/**
 * Erases who a member was. A group's overseer is refused until the group has another, unless `evenGroupOverseer`: the
 * retention sweep erases a leaver on time, and their group shows a deleted user until someone chooses its overseer.
 */
export async function anonymize(
  db: TransactionClient,
  memberId: MemberId,
  congregationId: number,
  actorId: number,
  { evenGroupOverseer = false }: { evenGroupOverseer?: boolean } = {},
): Promise<void> {
  const member = await db.member.findFirst({
    where: { id: memberId, congregationId },
    select: { id: true, anonymizedAt: true, leftAt: true, publisherGroupId: true },
  })
  if (!member) throw new NotFoundError('Member')
  if (member.anonymizedAt) return
  if (!evenGroupOverseer) await _ensureMemberIsNotGroupResponsible(db, memberId)
  // Before the scrub, which clears their group and the deputy link: the groups that list them, their own and the one
  // they assist.
  await touchGroupsListing(db, congregationId, memberId, [member.publisherGroupId])

  await db.member.update({
    // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
    where: { id_congregationId: { id: memberId, congregationId } },
    data: {
      firstname: 'Utilisateur',
      lastname: 'supprime',
      firstnameNormalized: stripDiacritics('Utilisateur'),
      lastnameNormalized: stripDiacritics('supprime'),
      phone: '',
      address: '',
      email: '',
      birthDate: null,
      baptismDate: null,
      arrivedAt: null,
      publisherSince: null,
      lastPastoralVisitAt: null,
      isMale: null,
      isHelder: false,
      isServant: false,
      isAnointed: false,
      publisherGroupId: null,
      anonymizedAt: new Date(),
      ...(member.leftAt == null ? { leftAt: new Date() } : {}),
    },
  })

  await db.publisherGroup.updateMany({ where: { deputyId: memberId }, data: { deputyId: null } })
  // Emergency contacts hold third-party PII and anonymize is an UPDATE, so the
  // FK cascade never fires — remove them explicitly.
  await purgeEmergencyContacts(db, memberId, congregationId)
  await syncBuiltInRoleAssignments(db, memberId, congregationId, null)
  // Anonymised is gone for good: the roles given by hand go too, not only the identity ones.
  await takeGivenRolesOfRecord(db, memberId, congregationId)

  await db.dataDeletionRecord.create({
    data: {
      entityType: 'Member',
      entityId: memberId,
      congregationId,
      requestedBy: `admin:${actorId}`,
      completedAt: new Date(),
    },
  })
  audit({ action: AuditAction.UserAnonymized, congregationId, actorId, entityType: 'Member', entityId: memberId })
}
