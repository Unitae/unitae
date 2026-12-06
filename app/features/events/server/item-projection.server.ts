import type { Item, Prisma } from '~/database/generated/client'
import { ScheduleKind } from '~/features/events/model/schedule.type'

// Parts and duties are items (plan T12). Readers read `Item` and hand out its own id, projected into the part and
// duty shapes the events read, where `partId` / `servicePartId` are the id of the template item the part copies (its
// `templateItemId`). An item's kind is its schedule's: a programme holds parts, a duty schedule duties. The old rows and
// their legacy keys are gone (plan 9e): an item's order is its position, then its own id (ITEM_TIE_BREAK, D6).

interface WithTemplateItem {
  id: number
  templateItemId: number | null
}

export type ItemKind = 'part' | 'service'

/** The schedule kind that holds each item kind: a programme holds parts, a duty schedule duties. */
export const SCHEDULE_KIND_OF: Readonly<Record<ItemKind, ScheduleKind>> = {
  part: ScheduleKind.Programme,
  service: ScheduleKind.Duty,
}

interface WithScheduleKind {
  schedule: { kind: string } | null
}

// The kinds go through `AND`, so that VISIBLE_ITEM (which sets `schedule`) spreads beside them without either losing.
// A reader writes no top-level `AND` of its own beside them: one would replace the other.
/** A programme's parts: the items of a programme schedule. */
export const PART_ITEMS = { AND: [{ schedule: { kind: ScheduleKind.Programme } }] } satisfies Prisma.ItemWhereInput
/** The duties: the items of a duty schedule. */
export const SERVICE_ITEMS = { AND: [{ schedule: { kind: ScheduleKind.Duty } }] } satisfies Prisma.ItemWhereInput
/** The items in a schedule, parts and duties (every item, since scheduleId is required, plan 9e). */
export const SCHEDULED_ITEMS = { scheduleId: { not: null } } satisfies Prisma.ItemWhereInput
/** What a reader includes or selects to tell an item's kind with itemKind or splitItems. */
export const ITEM_KIND = { schedule: { select: { kind: true } } } satisfies Prisma.ItemInclude

/** The last tie-break of every item order: the item's own id, after the position (D6). */
export const ITEM_TIE_BREAK = [{ id: 'asc' }] satisfies Prisma.ItemOrderByWithRelationInput[]

/** Today's order of a programme's parts. */
export const PART_ITEM_ORDER = [
  { order: 'asc' },
  { trackOrder: { sort: 'asc', nulls: 'last' } },
  ...ITEM_TIE_BREAK,
] satisfies Prisma.ItemOrderByWithRelationInput[]

/**
 * Parts across events in the programme's order: by event date, then position in the programme, the tie-break making
 * sure the order never depends on how Postgres stores the rows. A reader that lists parts then services and sorts the
 * whole by date (a stable sort) shows each meeting's parts, then its services, each in theirs.
 */
export const PART_ITEMS_BY_DATE = [
  { event: { startDate: 'asc' } },
  { order: 'asc' },
  ...ITEM_TIE_BREAK,
] satisfies Prisma.ItemOrderByWithRelationInput[]

/** Parts and duties of one list together (the board's programme with its services): by position, a part's track, then id. */
export const MIXED_ITEM_ORDER = [
  { order: 'asc' },
  { trackOrder: { sort: 'asc', nulls: 'last' } },
  ...ITEM_TIE_BREAK,
] satisfies Prisma.ItemOrderByWithRelationInput[]

/** Services across events, the same way. */
export const SERVICE_ITEMS_BY_DATE = [
  { event: { startDate: 'asc' } },
  { order: 'asc' },
  ...ITEM_TIE_BREAK,
] satisfies Prisma.ItemOrderByWithRelationInput[]

/** Today's order of an event's services. */
export const SERVICE_ITEM_ORDER = [{ order: 'asc' }, ...ITEM_TIE_BREAK] satisfies Prisma.ItemOrderByWithRelationInput[]

// What a projection leaves out of an item: its template item, its schedule, its duty columns and the programme's.
const ORIGIN_KEYS = [
  'templateItemId',
  'schedule',
  // A duty's group or text holder and whether it may take one (spec D13): the shape of a part or a duty leaves them out.
  'allowsGroup',
  'allowsText',
  'assigneeGroupId',
  'assigneeText',
  'assigneeGroup',
] as const satisfies readonly (keyof Prisma.ItemSelect)[]
// What a part has and a service does not, the relations included.
const PROGRAMME_KEYS = [
  'topic',
  'section',
  'track',
  'trackOrder',
  'durationMin',
  'speakerLabel',
  'readerLabel',
  'assistantId',
  'allowExternalSpeaker',
  'externalSpeakerId',
  'assistant',
  'externalSpeaker',
] as const satisfies readonly (keyof Prisma.ItemSelect)[]

type OriginKey = (typeof ORIGIN_KEYS)[number]
type ProgrammeKey = (typeof PROGRAMME_KEYS)[number]

// The columns of a part and of a duty, in their schema order: a row comes out with its keys in that order, so anything
// that prints a row (the reference files) reads the same.
const PART_COLUMNS = [
  'id',
  'topic',
  'note',
  'hasConflict',
  'name',
  'section',
  'track',
  'trackOrder',
  'order',
  'durationMin',
  'speakerLabel',
  'readerLabel',
  'eventId',
  'scheduleId',
  'partId',
  'presetId',
  'assigneeId',
  'assistantId',
  'allowExternalSpeaker',
  'externalSpeakerId',
  'createdAt',
  'updatedAt',
  'congregationId',
] as const
const SERVICE_COLUMNS = [
  'id',
  'note',
  'hasConflict',
  'name',
  'order',
  'eventId',
  'scheduleId',
  'servicePartId',
  'presetId',
  'assigneeId',
  'createdAt',
  'updatedAt',
  'congregationId',
] as const

// Compile-time: the projections carry those columns, no more and no fewer, so a column added to one side fails here.
type SameKeys<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const PART_SHAPE: SameKeys<Exclude<keyof Item, OriginKey> | 'partId', (typeof PART_COLUMNS)[number]> = true
const SERVICE_SHAPE: SameKeys<
  Exclude<keyof Item, OriginKey | ProgrammeKey> | 'servicePartId',
  (typeof SERVICE_COLUMNS)[number]
> = true
void PART_SHAPE
void SERVICE_SHAPE

/** The row with `columns` first, in that order, then its other keys (the included relations) as they came. */
function inColumnOrder<T extends object>(row: T, columns: readonly string[]): T {
  const source = row as Record<string, unknown>
  const ordered: Record<string, unknown> = {}
  for (const column of columns) if (column in source) ordered[column] = source[column]
  for (const key of Object.keys(source)) if (!(key in ordered)) ordered[key] = source[key]
  return ordered as T
}

function without<T extends object, K extends string>(row: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...row } as Record<string, unknown>
  for (const key of keys) delete copy[key]
  return copy as Omit<T, K>
}

/** Whether an item is a part or a duty: its schedule's kind. A reader reads only items in a schedule (SCHEDULED_ITEMS). */
export function itemKind(item: WithScheduleKind): ItemKind {
  if (item.schedule?.kind === ScheduleKind.Programme) return 'part'
  if (item.schedule?.kind === ScheduleKind.Duty) return 'service'
  throw new Error('An item outside a schedule has no kind: read SCHEDULED_ITEMS only')
}

/** The id a reader hands out for an item: its own. A part and a duty never share one. */
export function publicItemId(item: { id: number }): number {
  return item.id
}

/** The parts and the duties of a list of items, each kind in the list's order. */
export function splitItems<T extends WithScheduleKind>(items: T[]): { parts: T[]; services: T[] } {
  return {
    parts: items.filter(item => itemKind(item) === 'part'),
    services: items.filter(item => itemKind(item) === 'service'),
  }
}

/** A part as the events read it: the item's id, and the id of the template item it copies as `partId`. */
export function asEventPart<T extends WithTemplateItem>(
  item: T,
): Omit<T, OriginKey> & { id: number; partId: number | null } {
  return inColumnOrder(
    { ...without(item, ORIGIN_KEYS), id: item.id, partId: item.templateItemId ?? null },
    PART_COLUMNS,
  )
}

/**
 * A duty as the events read it: the item's id, the id of the template item it copies as `servicePartId`, no programme
 * columns.
 */
export function asEventServicePart<T extends WithTemplateItem>(
  item: T,
): Omit<T, OriginKey | ProgrammeKey> & { id: number; servicePartId: number | null } {
  return inColumnOrder(
    {
      ...without(item, [...ORIGIN_KEYS, ...PROGRAMME_KEYS]),
      id: item.id,
      servicePartId: item.templateItemId ?? null,
    },
    SERVICE_COLUMNS,
  )
}

/**
 * The item a request names (`itemId`, the form's `templateItemId` or the item's own id). Answers null for a missing or
 * malformed id, which the caller refuses. The id is returned unchecked: resolveEventItem is the one call that reads and
 * checks it (an item of that kind on that event). The old names (`partId`, `roleId`, legacy event ids) are not read.
 */
export function itemIdFromRequest(itemId: string | null): number | null {
  if (itemId == null) return null
  const id = Number(itemId)
  return Number.isInteger(id) && id > 0 ? id : null
}
