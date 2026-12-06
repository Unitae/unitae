import type { Prisma } from '~/database/generated/client'
import { programmeTemplate } from '~/features/events/model/empty-meetings'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { kindOfSlot, type PartRoleKind } from '~/features/events/server/allowed-roles.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// The template side reads its items (plan 9b, 9e): a template part or duty is a TemplateItem, in the schedule template it
// sits in. A kind's items are those of the schedule templates it links (D2). A read hands out the item's own id as `id`
// (plan 9e: the page ids of the previous image are gone with the old rows).

export type TemplateItemKind = 'part' | 'service'

/** What classifies a template item: its schedule template's kind, else whether it has a catalogue key (a duty has one). */
export interface TemplateItemKindFields {
  scheduleTemplate: { kind: string } | null
  key: string | null
}

/**
 * An item's kind: a programme's items are parts, a duty schedule's duties. An item no schedule template holds (none is
 * written since 9e-1; the 9e-2 backfill makes every item placed) is a duty when it has a catalogue key, a part when it has none.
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
  scheduleTemplateId: true,
  presetId: true,
  scheduleTemplate: { select: { kind: true } },
  allowedRoles: { select: { roleId: true, slot: true } },
} satisfies Prisma.TemplateItemSelect

export type TemplateItemRow = Prisma.TemplateItemGetPayload<{ select: typeof TEMPLATE_ITEM_SELECT }>

/** A template part as the readers hand it out: `id` is the item's own id. */
export interface TemplatePartRead {
  id: number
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
  scheduleTemplateId: number | null
  allowedRoles: { roleId: number; asKind: PartRoleKind }[]
}

/** A duty as the readers hand it out: `id` is the item's own id. */
export interface TemplateServiceRead {
  id: number
  name: string
  key: string
  order: number
  scheduleTemplateId: number | null
  presetId: number | null
  allowsGroup: boolean
  allowsText: boolean
  allowedRoles: { roleId: number }[]
}

/** The items of one kind among `items`, projected, by position then the item's id (D6). */
function projectKind<R extends { id: number; order: number }>(
  items: TemplateItemRow[],
  kind: TemplateItemKind,
  project: (item: TemplateItemRow) => R,
): R[] {
  return items
    .filter(item => templateItemKind(item) === kind)
    .map(project)
    .sort((a, b) => a.order - b.order || a.id - b.id)
}

/** A list of template items' parts, in their order. */
export function templatePartsOf(items: TemplateItemRow[]): TemplatePartRead[] {
  return projectKind(items, 'part', item => ({
    id: item.id,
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
    scheduleTemplateId: item.scheduleTemplateId,
    // The slot back to its kind: the reader's slot is the « second » one, every other the speaker's (ITEM_SLOT).
    allowedRoles: item.allowedRoles.map(role => ({ roleId: role.roleId, asKind: kindOfSlot(role.slot) })),
  }))
}

/** A list of template items' duties, in their order. */
export function templateServicesOf(items: TemplateItemRow[]): TemplateServiceRead[] {
  return projectKind(items, 'service', item => ({
    id: item.id,
    name: item.name,
    // A duty's key is never null: its kind is decided by it when it has no schedule template.
    key: item.key ?? '',
    order: item.order,
    scheduleTemplateId: item.scheduleTemplateId,
    presetId: item.presetId,
    allowsGroup: item.allowsGroup,
    allowsText: item.allowsText,
    allowedRoles: item.allowedRoles.map(role => ({ roleId: role.roleId })),
  }))
}

/** The rooms a template part is held in (`room` the schedule template's room). */
export interface TemplatePartRoomRead {
  roomId: number
  room: { name: string | null; key: string | null; order: number }
}

/**
 * The rooms of these template parts, by their item ids, for the parts' placement (give-programme's placesOf). Read from the
 * items' room twin (TemplateItemRoom).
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

/** The counts of a schedule template holding `items` items: all of them parts in a programme, all duties in a duty schedule. */
export function templateCountsOf(kind: string, items: number): TemplateItemCounts {
  return {
    parts: kind === ScheduleKind.Programme ? items : 0,
    serviceParts: kind === ScheduleKind.Duty ? items : 0,
  }
}

/** The counts of a schedule template, by sort. */
export interface TemplateItemCounts {
  parts: number
  serviceParts: number
}

/** What withProgrammeCounts reads of a kind: its schedule templates, with their kind and how many items each holds. */
export interface ProgrammeCountRow {
  scheduleTemplates: { scheduleTemplate: { kind: string; _count: { items: number } } }[]
}

/**
 * The counts programmeTemplate reads (empty-meetings.ts), from a kind selected with its schedule templates and their
 * counts: each schedule template's items, which all share its kind. `_count` of the row (its events, on the list) is kept.
 */
export type ProgrammeCounted<T> = Omit<T, 'scheduleTemplates'> & {
  scheduleTemplates: { scheduleTemplate: { kind: string; _count: TemplateItemCounts } }[]
}

export function withProgrammeCounts<T extends ProgrammeCountRow>(row: T): ProgrammeCounted<T> {
  const { scheduleTemplates, ...rest } = row
  return {
    ...rest,
    scheduleTemplates: scheduleTemplates.map(link => ({
      scheduleTemplate: {
        kind: link.scheduleTemplate.kind,
        _count: templateCountsOf(link.scheduleTemplate.kind, link.scheduleTemplate._count.items),
      },
    })),
  } as ProgrammeCounted<T>
}

/**
 * What a reader includes to read a kind's items: the items of each schedule template it links, with their kind, keys,
 * allowed roles and order. withPartsAndDuties and the counts read them (D2).
 */
export const TEMPLATE_ITEMS_INCLUDE = {
  scheduleTemplates: {
    orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
    select: { scheduleTemplate: { select: { id: true, kind: true, items: { select: TEMPLATE_ITEM_SELECT } } } },
  },
} satisfies Prisma.EventTemplateInclude

/** The items a kind read with TEMPLATE_ITEMS_INCLUDE holds, across its schedule templates. */
export function kindItemsOf(
  scheduleTemplates: { scheduleTemplate: { items: TemplateItemRow[] } }[],
): TemplateItemRow[] {
  return scheduleTemplates.flatMap(link => link.scheduleTemplate.items)
}

/** What a schedule template read includes to read its own items (SCHEDULE_TEMPLATE_ITEMS: its parts and duties). */
export const SCHEDULE_TEMPLATE_ITEMS_INCLUDE = {
  items: { select: TEMPLATE_ITEM_SELECT },
} satisfies Prisma.ScheduleTemplateInclude

/** A schedule template read with SCHEDULE_TEMPLATE_ITEMS_INCLUDE, its items as parts and duties. */
export function withItemsPartsAndDuties<T extends { items: TemplateItemRow[] }>({ items, ...row }: T) {
  return { ...row, parts: templatePartsOf(items), serviceParts: templateServicesOf(items) }
}

/** A kind read with TEMPLATE_ITEMS_INCLUDE, its items as parts and duties (its schedule templates' links left out). */
export function withPartsAndDuties<
  T extends { scheduleTemplates: { scheduleTemplate: { items: TemplateItemRow[] } }[] },
>({ scheduleTemplates, ...row }: T) {
  const items = kindItemsOf(scheduleTemplates)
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
  const { scheduleTemplates, _count, ...template } = withProgrammeCounts(row) as ProgrammeCounted<T> & {
    _count?: object
  }
  const counted = programmeTemplate({ key: (template as { key?: string | null }).key ?? null, scheduleTemplates })
  return { ...template, _count: { parts: counted?.parts ?? 0, serviceParts: counted?.services ?? 0 } }
}
