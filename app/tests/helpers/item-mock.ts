// For unit tests written against the old item models: readers query `db.item`, and this sends each call to the test's
// own `programmeItems` or `dutyItems` mock, so a test keeps its fixtures and its assertions on results, and reads its
// calls on those mocks (a call's `where` is the item query's). The kind comes from the schedule kind a PART_ITEMS or
// SERVICE_ITEMS spread names (`where.AND[].schedule.kind`): a query that names neither or both throws, so a reader that
// drops its kind filter fails here. Mocked rows carry no `schedule`: itemKind and splitItems cannot run on them. A
// fixture's id is the item's own (as Prisma, a select without `id` gets none). A fixture's `partId` / `servicePartId` is
// the id of the template item it copies, which the mock hands on as the item's `templateItemId`. Writers are tested
// against a `db.item` mock of their own, never through this.

import type { Mock } from 'vitest'

type Args =
  | { where?: Record<string, unknown>; select?: Record<string, unknown>; include?: Record<string, unknown> }
  | undefined
type Model = Partial<Record<'findMany' | 'findFirst', (args: Args) => unknown>>
type Row = Record<string, unknown>

/** The kind its schedule gives, from a PART_ITEMS or SERVICE_ITEMS spread (`AND: [{ schedule: { kind } }]`). */
function scheduleKindOf(where: Record<string, unknown>): string | undefined {
  const and = Array.isArray(where.AND) ? (where.AND as Record<string, unknown>[]) : []
  for (const clause of and) {
    const schedule = clause.schedule as { kind?: string } | undefined
    if (schedule?.kind) return schedule.kind
  }
  return undefined
}

function kindOf(args: Args): 'part' | 'service' {
  const where = args?.where ?? {}
  const kind = scheduleKindOf(where)
  const part = kind === 'programme'
  const service = kind === 'duty'
  if (part && !service) return 'part'
  if (service && !part) return 'service'
  throw new Error(
    'An item query must name one kind at its top level: spread PART_ITEMS or SERVICE_ITEMS into its where',
  )
}

/** Far from any fixture's ids, so a room row never shares an id with an item. */
const ROOM_ID_OFFSET = 1_000_000

/**
 * A part's one room row, as the rooms trigger keeps it beside every part (parallel rooms): its people and conflict, in the
 * room its track names (the main room without one). Given only to a query that reads rooms, and never over a fixture's.
 */
function roomRowOf(item: Row): Row[] {
  const track = typeof item.track === 'string' ? item.track : ''
  return [
    {
      id: (typeof item.id === 'number' ? item.id : 0) + ROOM_ID_OFFSET,
      roomId: 1,
      assigneeId: item.assigneeId ?? null,
      assistantId: item.assistantId ?? null,
      externalSpeakerId: item.externalSpeakerId ?? null,
      hasConflict: item.hasConflict ?? false,
      room: { name: track === '' ? null : track, key: track === '' ? 'main' : null, order: 0 },
      ...('assignee' in item && { assignee: item.assignee }),
      ...('assistant' in item && { assistant: item.assistant }),
      ...('externalSpeaker' in item && { externalSpeaker: item.externalSpeaker }),
    },
  ]
}

function asItem(row: unknown, kind: 'part' | 'service', selectsId: boolean, readsRooms = false): unknown {
  if (row == null || typeof row !== 'object') return row
  const { id, ...rest } = row as Row
  // As Prisma does, a query whose select leaves `id` out gets no id.
  const item: Row = selectsId ? { id, ...rest } : rest
  if (kind === 'part' && readsRooms && !('rooms' in item)) item.rooms = roomRowOf(row as Row)
  const templateItemId = kind === 'part' ? item.partId : item.servicePartId
  return { templateItemId: templateItemId ?? null, ...item }
}

async function route(models: { part?: Model; service?: Model }, method: 'findMany' | 'findFirst', args: Args) {
  const kind = kindOf(args)
  const target = (kind === 'part' ? models.part : models.service)?.[method]
  if (!target) throw new Error(`No ${kind} mock for item.${method}`)
  const result = await target(args)
  const selectsId = args?.select == null || args.select.id === true
  const readsRooms = args?.select?.rooms != null || args?.include?.rooms != null
  return Array.isArray(result)
    ? result.map(row => asItem(row, kind, selectsId, readsRooms))
    : asItem(result, kind, selectsId, readsRooms)
}

/** A `db.item` mock over the test's part and service mocks. */
type ItemModels = { programmeItems?: Model; dutyItems?: Model }

export function itemMock(models: ItemModels) {
  const byKind = { part: models.programmeItems, service: models.dutyItems }
  return {
    findMany: (args: Args) => route(byKind, 'findMany', args),
    findFirst: (args: Args) => route(byKind, 'findFirst', args),
  }
}

/** The same db with `item` routed over its own `programmeItems` and `dutyItems` mocks, read when called. */
export function withItemMock<T extends object>(db: T): T {
  Object.defineProperty(db, 'item', {
    get: () => itemMock(db as ItemModels),
    enumerable: false,
    configurable: true,
  })
  return db
}

/** The test's own part and duty mocks, under the names withItemMock gave them, typed for the test that asserts on them. */
export interface ItemMockParts {
  programmeItems: { findMany: Mock; findFirst: Mock }
  dutyItems: { findMany: Mock; findFirst: Mock }
}

/** The db withItemMock returned, with its part and duty mocks typed (a test's view only: the same object). */
export function itemMockParts<T extends object>(db: T): T & ItemMockParts {
  return db as T & ItemMockParts
}
