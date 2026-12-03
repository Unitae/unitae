import type { DutyGroup, DutyHolderKinds, DutyOnPage } from '~/features/events/model/duty-holder'
import { getLocale } from '~/i18n/paraglide/runtime'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// Whether a duty may go to a publisher group or to a text, beside a person (spec D61): on an event's duty, and on a
// schedule template's, whose items the database mirrors from its services without these two columns.

/** A duty that goes to a person only. */
export const NO_HOLDER_KINDS: DutyHolderKinds = { allowsGroup: false, allowsText: false }

/** What these template duties allow, by the id « Modèles de planning » knows them by. */
export async function templateDutyHolderKinds(
  db: TransactionClient,
  servicePartIds: number[],
  congregationId: number,
): Promise<Map<number, DutyHolderKinds>> {
  if (servicePartIds.length === 0) return new Map()
  const rows = await db.templateItem.findMany({
    where: { legacyServiceId: { in: servicePartIds }, congregationId },
    select: { legacyServiceId: true, allowsGroup: true, allowsText: true },
  })
  return new Map(
    rows.flatMap(({ legacyServiceId, ...kinds }) => (legacyServiceId == null ? [] : [[legacyServiceId, kinds]])),
  )
}

/** Sets what a template's duty allows. Null when it already did, else what it allowed. */
export async function setTemplateDutyHolderKinds(
  db: TransactionClient,
  servicePartId: number,
  kinds: DutyHolderKinds,
  congregationId: number,
): Promise<DutyHolderKinds | null> {
  const before =
    (await templateDutyHolderKinds(db, [servicePartId], congregationId)).get(servicePartId) ?? NO_HOLDER_KINDS
  if (sameKinds(before, kinds)) return null
  await db.templateItem.updateMany({ where: { legacyServiceId: servicePartId, congregationId }, data: kinds })
  return before
}

/** Sets what an event's duty allows; a group or a text that holds it keeps it. Null when it already did, else what it allowed. */
export async function setDutyHolderKinds(
  db: TransactionClient,
  itemId: number,
  kinds: DutyHolderKinds,
  congregationId: number,
): Promise<DutyHolderKinds | null> {
  const before = await db.item.findFirst({
    where: { id: itemId, congregationId },
    select: { allowsGroup: true, allowsText: true },
  })
  if (before == null || sameKinds(before, kinds)) return null
  await db.item.update({ where: { id_congregationId: { id: itemId, congregationId } }, data: kinds })
  return before
}

/**
 * Keeps in the audit who may take a duty from now on: the roles added and removed, and whether a group or a text may,
 * when that changed (`before` null: it did not).
 */
export function auditDutyRights(
  change: {
    roles: { added: number[]; removed: number[] }
    before: DutyHolderKinds | null
    after: DutyHolderKinds | undefined
  },
  duty: { entityType: 'Item' | 'TemplateServicePart'; entityId: number; congregationId: number; actorId: number },
): void {
  const { added, removed } = change.roles
  const { before, after } = change
  const holders = before == null || after == null || sameKinds(before, after) ? null : { from: before, to: after }
  if (added.length === 0 && removed.length === 0 && holders == null) return
  audit({
    action: AuditAction.ServicePartAllowedRolesChanged,
    ...duty,
    metadata: { added, removed, ...(holders != null && { holders }) },
  })
}

const sameKinds = (a: DutyHolderKinds, b: DutyHolderKinds) =>
  a.allowsGroup === b.allowsGroup && a.allowsText === b.allowsText

/** The groups these duties may go to: none when no duty goes to a group. */
export function dutyGroupsFor(
  db: TransactionClient,
  duties: readonly DutyOnPage[],
  congregationId: number,
): Promise<DutyGroup[]> {
  return duties.some(duty => duty.allowsGroup) ? listDutyGroups(db, congregationId) : Promise.resolve([])
}

/** The groups a duty may go to, by name, each with its overseer and how many it counts (those who left aside). */
export async function listDutyGroups(db: TransactionClient, congregationId: number): Promise<DutyGroup[]> {
  const groups = await db.publisherGroup.findMany({
    where: { congregationId },
    select: {
      id: true,
      name: true,
      responsible: { select: { firstname: true, lastname: true } },
      // biome-ignore lint/style/useNamingConvention: Prisma aggregate field
      _count: { select: { members: { where: { leftAt: null } } } },
    },
  })
  return groups
    .map(({ _count, ...group }) => ({ ...group, members: _count.members }))
    .sort((a, b) => a.name.localeCompare(b.name, getLocale(), { sensitivity: 'base' }))
}
