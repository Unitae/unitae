import type { Prisma } from '~/database/generated/client'
import { programmeTemplate } from '~/features/events/model/empty-meetings'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { kindOfSlot, type PartRoleKind } from '~/features/events/server/allowed-roles.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// The template side reads its items (plan 9b): a template part or duty is a TemplateItem, written beside the old
// TemplatePart / TemplateServicePart rows its triggers mirror (`legacyPartId` / `legacyServiceId`). The readers hand out
// the item's own id as `id` (plan 9c, round 2): what the forms post back, what the item projection and an item made from
// the template point at (plan T12), and what a repetition's assignees are keyed by. The old row's id is not handed out:
// the action handlers translate a posted id to the old row through the item (templateOfItem) while the writers still
// write old rows. Rooms are read through the item twin (TemplateItemRoom, 9c).

export type TemplateItemKind = 'part' | 'service'

/** What classifies a template item: its schedule template's kind, else the legacy key it mirrors. */
export interface TemplateItemKindFields {
  scheduleTemplate: { kind: string } | null
  legacyPartId: number | null
  legacyServiceId: number | null
}

/**
 * An item's kind (plan 9b): a programme's items are parts, a duty schedule's duties. An item no schedule template
 * holds (`scheduleTemplateId` null, still owned by its kind) is a part when it mirrors a part and a duty when it mirrors
 * a duty. Null for an item of neither: a reader leaves it out and logs it.
 */
export function templateItemKind(item: TemplateItemKindFields): TemplateItemKind | null {
  if (item.scheduleTemplate?.kind === ScheduleKind.Programme) return 'part'
  if (item.scheduleTemplate?.kind === ScheduleKind.Duty) return 'service'
  if (item.legacyPartId != null) return 'part'
  if (item.legacyServiceId != null) return 'service'
  return null
}

// The same rule as templateItemKind, as where clauses: a reader filters in the query with these and counts with the function.
/** The parts of a kind or of a schedule template: the items templateItemKind calls parts. */
export const TEMPLATE_PART_ITEMS = {
  OR: [
    { scheduleTemplate: { kind: ScheduleKind.Programme } },
    { scheduleTemplateId: null, legacyPartId: { not: null } },
  ],
} satisfies Prisma.TemplateItemWhereInput
/** The duties of a kind or of a schedule template. */
export const TEMPLATE_SERVICE_ITEMS = {
  OR: [{ scheduleTemplate: { kind: ScheduleKind.Duty } }, { scheduleTemplateId: null, legacyServiceId: { not: null } }],
} satisfies Prisma.TemplateItemWhereInput

/** What a reader selects of a template item to project it: its kind, its keys, its allowed roles and its order. */
export const TEMPLATE_ITEM_SELECT = {
  id: true,
  legacyPartId: true,
  legacyServiceId: true,
  name: true,
  key: true,
  section: true,
  track: true,
  trackOrder: true,
  order: true,
  durationMin: true,
  allowExternalSpeaker: true,
  speakerLabel: true,
  readerLabel: true,
  allowsGroup: true,
  allowsText: true,
  templateId: true,
  scheduleTemplateId: true,
  presetId: true,
  scheduleTemplate: { select: { kind: true } },
  allowedRoles: { select: { roleId: true, slot: true } },
} satisfies Prisma.TemplateItemSelect

export type TemplateItemRow = Prisma.TemplateItemGetPayload<{ select: typeof TEMPLATE_ITEM_SELECT }>

/**
 * A template part as the readers hand it out: `id` is the template item's id. `legacyId` is the old row it mirrors, for
 * the hidden field an old page of the previous image reads (plan 9c, round 2): never a stand-in for `id`, and null for an
 * item with no old row.
 */
export interface TemplatePartRead {
  id: number
  legacyId: number | null
  name: string
  section: string
  track: string
  trackOrder: number | null
  order: number
  durationMin: number | null
  allowExternalSpeaker: boolean
  speakerLabel: string | null
  readerLabel: string | null
  presetId: number | null
  templateId: number | null
  scheduleTemplateId: number | null
  allowedRoles: { roleId: number; asKind: PartRoleKind }[]
}

/** A duty as the readers hand it out: `id` is the template item's id, `legacyId` the old row it mirrors (as a part's). */
export interface TemplateServiceRead {
  id: number
  legacyId: number | null
  name: string
  key: string
  order: number
  templateId: number | null
  scheduleTemplateId: number | null
  presetId: number | null
  allowsGroup: boolean
  allowsText: boolean
  allowedRoles: { roleId: number }[]
}

/**
 * The items of one kind among `items`, projected, in the order the old rows had: by `order`, then the old row's id, the
 * items with none last, then the item's own id. Direct items (no old row) keep their place once the writers stop mirroring.
 */
function projectKind<R extends { id: number; order: number }>(
  items: TemplateItemRow[],
  kind: TemplateItemKind,
  project: (item: TemplateItemRow) => R,
  legacyIdOf: (item: TemplateItemRow) => number | null,
): R[] {
  const rows = items
    .filter(item => templateItemKind(item) === kind)
    .map(item => ({ row: project(item), legacy: legacyIdOf(item) }))
  return rows
    .sort((a, b) => a.row.order - b.row.order || compareLegacy(a.legacy, b.legacy) || a.row.id - b.row.id)
    .map(({ row }) => row)
}

/** Ascending, the items without an old row last. */
function compareLegacy(a: number | null, b: number | null): number {
  if (a === b) return 0
  if (a == null) return 1
  if (b == null) return -1
  return a - b
}

/** A list of template items' parts, as the old TemplatePart rows read (without rooms), in the old order. */
export function templatePartsOf(items: TemplateItemRow[]): TemplatePartRead[] {
  return projectKind(
    items,
    'part',
    item => ({
      id: item.id,
      legacyId: item.legacyPartId,
      name: item.name,
      section: item.section,
      track: item.track,
      trackOrder: item.trackOrder,
      order: item.order,
      durationMin: item.durationMin,
      allowExternalSpeaker: item.allowExternalSpeaker,
      speakerLabel: item.speakerLabel,
      readerLabel: item.readerLabel,
      presetId: item.presetId,
      templateId: item.templateId,
      scheduleTemplateId: item.scheduleTemplateId,
      // The slot back to its kind: the reader's slot is the « second » one, every other the speaker's (ITEM_SLOT).
      allowedRoles: item.allowedRoles.map(role => ({ roleId: role.roleId, asKind: kindOfSlot(role.slot) })),
    }),
    item => item.legacyPartId,
  )
}

/** A list of template items' duties, as the old TemplateServicePart rows read, in the old order. */
export function templateServicesOf(items: TemplateItemRow[]): TemplateServiceRead[] {
  return projectKind(
    items,
    'service',
    item => ({
      id: item.id,
      legacyId: item.legacyServiceId,
      name: item.name,
      // A duty's key is never null: the mirror copies TemplateServicePart.key, which is NOT NULL.
      key: item.key ?? '',
      order: item.order,
      templateId: item.templateId,
      scheduleTemplateId: item.scheduleTemplateId,
      presetId: item.presetId,
      allowsGroup: item.allowsGroup,
      allowsText: item.allowsText,
      allowedRoles: item.allowedRoles.map(role => ({ roleId: role.roleId })),
    }),
    item => item.legacyServiceId,
  )
}

/** The rooms a template part is held in, as TemplatePartRoom reads them (`room` the schedule template's room). */
export interface TemplatePartRoomRead {
  roomId: number
  room: { name: string | null; key: string | null; order: number }
}

/**
 * The rooms of these template parts, by their item ids, for the parts' placement (give-programme's placesOf). Read from the
 * items' room twin (TemplateItemRoom), which an old row's room rows are mirrored onto (plan 9c).
 */
export async function partRoomsOf(
  db: TransactionClient,
  partIds: number[],
  congregationId: number,
): Promise<Map<number, TemplatePartRoomRead[]>> {
  const rooms = new Map<number, TemplatePartRoomRead[]>()
  if (partIds.length === 0) return rooms
  const items = await db.templateItem.findMany({
    where: { id: { in: partIds }, congregationId },
    select: { id: true, rooms: { select: { roomId: true, room: { select: { name: true, key: true, order: true } } } } },
  })
  for (const item of items) rooms.set(item.id, item.rooms)
  return rooms
}

/**
 * The old counts of a schedule template holding `items` items: all of them parts in a programme, all duties in a duty
 * schedule (its items share its kind), none of the other (plan 9b).
 */
export function templateCountsOf(kind: string, items: number): TemplateItemCounts {
  return {
    parts: kind === ScheduleKind.Programme ? items : 0,
    serviceParts: kind === ScheduleKind.Duty ? items : 0,
  }
}

/** The old counts of a list of a kind's items, by kind (a kind's own, not placed in a schedule template yet). */
export function countItems(items: TemplateItemKindFields[]): TemplateItemCounts {
  const counts: TemplateItemCounts = { parts: 0, serviceParts: 0 }
  for (const item of items) {
    const kind = templateItemKind(item)
    if (kind === 'part') counts.parts += 1
    else if (kind === 'service') counts.serviceParts += 1
  }
  return counts
}

/** What withProgrammeCounts reads of a kind: its items not placed in a schedule template, and its schedule templates. */
export interface ProgrammeCountRow {
  key: string | null
  items: { legacyPartId: number | null; legacyServiceId: number | null; scheduleTemplate: { kind: string } | null }[]
  scheduleTemplates: { scheduleTemplate: { kind: string; _count: { items: number } } }[]
}

/** The old counts a row carries: its parts and its services. */
export interface TemplateItemCounts {
  parts: number
  serviceParts: number
}

/**
 * The counts programmeTemplate reads (empty-meetings.ts), from a kind selected with the items and their counts: its own
 * items not placed in a schedule template, counted by kind, and each schedule template's items, which all share its
 * kind. The old `_count` names stay, so the model and the lists keep their shape (plan 9b). `_count` of the row
 * (its events, on the list) is kept beside them.
 */
export type ProgrammeCounted<T> = Omit<T, 'items' | 'scheduleTemplates' | '_count'> & {
  _count: (T extends { _count: infer C } ? C : object) & TemplateItemCounts
  scheduleTemplates: { scheduleTemplate: { kind: string; _count: TemplateItemCounts } }[]
}

export function withProgrammeCounts<T extends ProgrammeCountRow>(row: T): ProgrammeCounted<T> {
  const { items, scheduleTemplates, _count, ...rest } = row as T & { _count?: object }
  return {
    ...rest,
    _count: { ...(_count ?? {}), ...countItems(items) },
    scheduleTemplates: scheduleTemplates.map(link => ({
      scheduleTemplate: {
        kind: link.scheduleTemplate.kind,
        _count: templateCountsOf(link.scheduleTemplate.kind, link.scheduleTemplate._count.items),
      },
    })),
  } as ProgrammeCounted<T>
}

/**
 * What a reader includes to read a kind's or a schedule template's items (both have them): every item, its kind, keys,
 * allowed roles and order. withPartsAndDuties and the counts read them.
 */
export const TEMPLATE_ITEMS_INCLUDE = { items: { select: TEMPLATE_ITEM_SELECT } } satisfies Prisma.EventTemplateInclude

/** A row read with TEMPLATE_ITEMS_INCLUDE, with its items as the old parts and duties (the old shapes, the old ids). */
export function withPartsAndDuties<T extends { items: TemplateItemRow[] }>({ items, ...row }: T) {
  return { ...row, parts: templatePartsOf(items), serviceParts: templateServicesOf(items) }
}

/** The counts programmeTemplate reads from a kind selected with TEMPLATE_PROGRAMME_COUNT, null for none. */
export function programmeCountsOf<T extends ProgrammeCountRow>(row: T | null): ProgrammeCounted<T> | null {
  return row && withProgrammeCounts(row)
}

/**
 * A kind read with TEMPLATE_PROGRAMME_COUNT, its counts as one total (parts and services) beside its own fields: what the
 * event page reads as its template. Null for no kind.
 */
export function programmeTotals<T extends ProgrammeCountRow>(row: T | null) {
  if (row == null) return null
  const { scheduleTemplates, _count, ...template } = withProgrammeCounts(row)
  const counted = programmeTemplate({ key: template.key, _count, scheduleTemplates })
  return { ...template, _count: { parts: counted?.parts ?? 0, serviceParts: counted?.services ?? 0 } }
}
