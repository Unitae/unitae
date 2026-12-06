import type { Prisma } from '~/database/generated/client'
import { TEMPLATE_PART_ITEMS, TEMPLATE_SERVICE_ITEMS } from '~/features/events/index.server'
import * as m from '~/i18n/paraglide/messages'
import { ConflictError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// What a role alone reserves. In each of these places an empty list of roles means "everyone": a board section no
// role restricts is read by all, a part or a service no role restricts may go to any publisher, a territory kind no
// role restricts may be held by anyone. Deleting a role removes it from every list it is on, so where it was the only
// one, the place opens to everyone without anybody deciding it. These are the places to settle first.

export interface SoleReservations {
  /** Board sections only this role may read. */
  sections: string[]
  /** Territory kinds only this role may hold; `name` is null for a built-in kind, labelled from its key. */
  territoryKinds: { key: string; name: string | null }[]
  /** Template parts and services only this role may take (per speaker or reader for a part). */
  templateSlots: { template: string; name: string }[]
  /** Parts and services of upcoming programmes only this role may take. */
  programmeSlots: number
}

export function hasSoleReservations(found: SoleReservations): boolean {
  return (
    found.sections.length > 0 ||
    found.territoryKinds.length > 0 ||
    found.templateSlots.length > 0 ||
    found.programmeSlots > 0
  )
}

/** The slots (ids, with a template part's asKind or an item's slot) where exactly one role is allowed. */
function soleSlotKeys(
  counts: { _count: { roleId: number }; asKind?: string | null; slot?: string | null }[],
  slotOf: (row: never) => number,
) {
  return new Set(
    counts.filter(row => row._count.roleId === 1).map(row => `${slotOf(row as never)}|${row.asKind ?? row.slot ?? ''}`),
  )
}

const key = (slot: number, asKind?: string | null) => `${slot}|${asKind ?? ''}`

export async function findSoleReservations(
  db: TransactionClient,
  roleId: number,
  congregationId: number,
): Promise<SoleReservations> {
  const now = new Date()

  const sectionRows = await db.boardSectionVisibilityRole.findMany({
    where: { roleId, congregationId },
    select: { sectionId: true, section: { select: { name: true } } },
  })
  const sectionCounts = await db.boardSectionVisibilityRole.groupBy({
    by: ['sectionId'],
    where: { sectionId: { in: sectionRows.map(row => row.sectionId) }, congregationId },
    _count: { roleId: true },
  })
  const soleSections = soleSlotKeys(sectionCounts, (row: { sectionId: number }) => row.sectionId)

  const kindRows = await db.territoryKindAllowedRole.findMany({
    where: { roleId, congregationId },
    select: { kindId: true, kind: { select: { key: true, name: true } } },
  })
  const kindCounts = await db.territoryKindAllowedRole.groupBy({
    by: ['kindId'],
    where: { kindId: { in: kindRows.map(row => row.kindId) }, congregationId },
    _count: { roleId: true },
  })
  const soleKinds = soleSlotKeys(kindCounts, (row: { kindId: number }) => row.kindId)

  // Template items, read by their kind (plan 9b): a part's slots by slot, a duty's by its one list.
  const partRows = await db.templateItemAllowedRole.findMany({
    where: { roleId, congregationId, item: TEMPLATE_PART_ITEMS },
    select: { itemId: true, slot: true, item: { select: { name: true, ...FILED_UNDER } } },
  })
  const partCounts = await db.templateItemAllowedRole.groupBy({
    by: ['itemId', 'slot'],
    where: { itemId: { in: partRows.map(row => row.itemId) }, congregationId },
    _count: { roleId: true },
  })
  const soleParts = soleSlotKeys(partCounts, (row: { itemId: number }) => row.itemId)

  const serviceRows = await db.templateItemAllowedRole.findMany({
    where: { roleId, congregationId, item: TEMPLATE_SERVICE_ITEMS },
    select: { itemId: true, item: { select: { name: true, ...FILED_UNDER } } },
  })
  const serviceCounts = await db.templateItemAllowedRole.groupBy({
    by: ['itemId'],
    where: { itemId: { in: serviceRows.map(row => row.itemId) }, congregationId },
    _count: { roleId: true },
  })
  const soleServices = soleSlotKeys(serviceCounts, (row: { itemId: number }) => row.itemId)

  // An upcoming programme's slots, from items (plan T12): a part's speaker and reader, a duty's single list (`main`).
  const itemRows = await db.itemAllowedRole.findMany({
    where: { roleId, congregationId, item: { event: { endDate: { gte: now } } } },
    select: { itemId: true, slot: true },
  })
  const itemCounts = await db.itemAllowedRole.groupBy({
    by: ['itemId', 'slot'],
    where: { itemId: { in: itemRows.map(row => row.itemId) }, congregationId },
    _count: { roleId: true },
  })
  const soleItems = soleSlotKeys(itemCounts, (row: { itemId: number }) => row.itemId)

  // A part restricted for both its speaker and its reader is one place to settle, named once.
  const templatePartSlots = new Map<number, { template: string; name: string }>()
  for (const row of partRows) {
    if (soleParts.has(key(row.itemId, row.slot))) {
      templatePartSlots.set(row.itemId, { template: filedUnder(row.item), name: row.item.name })
    }
  }

  return {
    sections: sectionRows.filter(row => soleSections.has(key(row.sectionId))).map(row => row.section.name),
    territoryKinds: kindRows.filter(row => soleKinds.has(key(row.kindId))).map(row => row.kind),
    templateSlots: [
      ...templatePartSlots.values(),
      ...serviceRows
        .filter(row => soleServices.has(key(row.itemId)))
        .map(row => ({ template: filedUnder(row.item), name: row.item.name })),
    ],
    programmeSlots: new Set(itemRows.filter(row => soleItems.has(key(row.itemId, row.slot))).map(row => row.itemId))
      .size,
  }
}

/**
 * Where a template item is named from: the first type using its schedule template (a type stands for its schedule
 * templates, plan 9e-1), else the schedule template itself by its name or, unnamed, by its sort's label (as « Modèles
 * de planning » shows it).
 */
const FILED_UNDER = {
  scheduleTemplate: {
    select: {
      name: true,
      kind: true,
      eventKinds: {
        orderBy: [{ order: 'asc' }, { eventKindId: 'asc' }],
        take: 1,
        select: { eventKind: { select: { name: true } } },
      },
    },
  },
} satisfies Prisma.TemplateItemSelect

function filedUnder(item: {
  scheduleTemplate: { name: string | null; kind: string; eventKinds: { eventKind: { name: string } }[] } | null
}) {
  const scheduleTemplate = item.scheduleTemplate
  const kind = scheduleTemplate?.eventKinds[0]?.eventKind.name
  if (kind != null) return kind
  if (scheduleTemplate?.name != null) return scheduleTemplate.name
  return scheduleTemplate?.kind === 'duty' ? m.programs_schedule_kind_duty() : m.programs_schedule_kind_programme()
}

/** Raised when a role still alone reserves something: deleting it would open those places to everyone. */
export class RoleReservesError extends ConflictError {
  constructor(public readonly reservations: SoleReservations) {
    super('This role is the only one reserving some places')
  }
}
