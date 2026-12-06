import type { Prisma } from '~/database/generated/client'
import { programmeTemplate } from '~/features/events/model/empty-meetings'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { kindOfSlot, type PartRoleKind } from '~/features/events/server/allowed-roles.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// The template side reads its items (plan 9b): a template part or duty is a TemplateItem, written beside the old
// TemplatePart / TemplateServicePart rows its triggers mirror (`legacyPartId` / `legacyServiceId`).
//
// The page ids keep the previous image's meaning for one release (plan 9c, round 4). A template read type's `id` is the
// old row's id when the item has one, else the item's id negated: what the forms of a page post as `partId` / `roleId`
// / `orderedIds`, so a tab that outlived the deploy, or a page of the previous image, posts what it always did, and a
// negative id is one no legacy lookup can match. The item's own id travels as `templateItemId`: what the forms post
// first, what the writers take (templateOfItem translates the rest), and what the item projection, an item made from
// the template and a repetition's assignees point at (plan T12). A consumer on the server takes `templateItemId`, never
// `id`. The page ids become item ids with the drop of the old tables (plan 9e), and then `id` is the item's own.
// Rooms are read through the item twin (TemplateItemRoom, 9c).

export type TemplateItemKind = 'part' | 'service'

/** What classifies a template item: its schedule template's kind, else whether it has a catalogue key (a duty has one). */
export interface TemplateItemKindFields {
  scheduleTemplate: { kind: string } | null
  key: string | null
}

/**
 * An item's kind (plan 9b): a programme's items are parts, a duty schedule's duties. An item no schedule template holds
 * (`scheduleTemplateId` null, still owned by its kind) is a duty when it has a catalogue key, a part when it has none:
 * a part never has one, a duty always does, whether the old rows wrote it or the app did.
 */
export function templateItemKind(item: TemplateItemKindFields): TemplateItemKind {
  if (item.scheduleTemplate?.kind === ScheduleKind.Programme) return 'part'
  if (item.scheduleTemplate?.kind === ScheduleKind.Duty) return 'service'
  return item.key == null ? 'part' : 'service'
}

// The same rule as templateItemKind, as where clauses: a reader filters in the query with these and counts with the function.
/** The parts of a kind or of a schedule template: the items templateItemKind calls parts. */
export const TEMPLATE_PART_ITEMS = {
  OR: [{ scheduleTemplate: { kind: ScheduleKind.Programme } }, { scheduleTemplateId: null, key: null }],
} satisfies Prisma.TemplateItemWhereInput
/** The duties of a kind or of a schedule template. */
export const TEMPLATE_SERVICE_ITEMS = {
  OR: [{ scheduleTemplate: { kind: ScheduleKind.Duty } }, { scheduleTemplateId: null, key: { not: null } }],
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

/** A template part as the readers hand it out (see the header for `id` and `templateItemId`). */
export interface TemplatePartRead {
  /** The old row's id, or -templateItemId for an item with none. */
  id: number
  templateItemId: number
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

/** A duty as the readers hand it out (see the header for `id` and `templateItemId`). */
export interface TemplateServiceRead {
  /** The old row's id, or -templateItemId for an item with none. */
  id: number
  templateItemId: number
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
 * items with none last, then the item's own id (never the page id, negative for those). Direct items (no old row) keep
 * their place once the writers stop mirroring.
 */
function projectKind<R extends { templateItemId: number; order: number }>(
  items: TemplateItemRow[],
  kind: TemplateItemKind,
  project: (item: TemplateItemRow) => R,
  legacyIdOf: (item: TemplateItemRow) => number | null,
): R[] {
  const rows = items
    .filter(item => templateItemKind(item) === kind)
    .map(item => ({ row: project(item), legacy: legacyIdOf(item) }))
  return rows
    .sort(
      (a, b) =>
        a.row.order - b.row.order || compareLegacy(a.legacy, b.legacy) || a.row.templateItemId - b.row.templateItemId,
    )
    .map(({ row }) => row)
}

/** The page id of an item: its old row's id, else the item's id negated (no legacy lookup can match it). */
function pageIdOf(item: TemplateItemRow, legacyId: number | null): number {
  return legacyId ?? -item.id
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
      id: pageIdOf(item, item.legacyPartId),
      templateItemId: item.id,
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
      id: pageIdOf(item, item.legacyServiceId),
      templateItemId: item.id,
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
  items: { key: string | null; scheduleTemplate: { kind: string } | null }[]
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
