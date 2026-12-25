import { beforeEach, describe, expect, it, vi } from 'vitest'

// The meeting items of an archive: restored straight onto items of their event, each in the schedule the archive names
// when it came, else the event's own of its kind, made at the insert (restoredScheduleOf), never a null.

const files: Record<string, unknown[]> = {}
vi.mock('./ndjson-archive', () => ({
  readNdjsonFile: (_zip: unknown, name: string) => Promise.resolve(files[name] ?? []),
  fallbackServiceOrders: () => new Map<number, number>(),
}))
vi.mock('./import-meeting-rooms.server', () => ({ carriesMeetingRooms: () => false }))
const restored: unknown[][] = []
vi.mock('~/features/events/index.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/features/events/index.server')>()),
  restoredScheduleOf: vi.fn((_db: unknown, eventId: number, kind: string, congregationId: number, status?: string) => {
    restored.push([eventId, kind, congregationId, status])
    return Promise.resolve(kind === 'programme' ? 60 : 61)
  }),
}))

const { importEventParts, importEventServiceParts, importEventPartAllowedRoles, importEventServicePartAllowedRoles } =
  await import('./import-event-items.server')
const { EntityIdMap } = await import('./data-transfer.type')

const created: Record<string, unknown>[] = []
const allowed: { data: unknown[] }[] = []
const db = {
  item: {
    create: vi.fn(({ data }: { data: Record<string, unknown> }) => {
      created.push(data)
      return Promise.resolve({ id: 900 + created.length })
    }),
  },
  itemAllowedRole: {
    createMany: vi.fn((args: { data: unknown[] }) => {
      allowed.push(args)
      return Promise.resolve({ count: args.data.length })
    }),
  },
}

function mapped() {
  const idMap = new EntityIdMap()
  idMap.set('events', 1, 10)
  idMap.set('schedules', 5, 50)
  idMap.set('schedule-events-programme', 50, 10)
  idMap.set('programme-template-parts', 4, 401)
  idMap.set('roles', 3, 30)
  return idMap
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const key of Object.keys(files)) delete files[key]
  created.length = 0
  allowed.length = 0
  restored.length = 0
})

const ARCHIVED = new Map<number, string>([[10, 'released']])

describe('importEventParts', () => {
  it('restores a part onto its item, its template item the archive names, in its schedule when that came', async () => {
    files['programme-part-assignments'] = [
      {
        id: 6,
        topic: 'Actes',
        note: '',
        hasConflict: false,
        name: 'Lecture',
        section: 'Joyaux',
        track: '',
        order: 1,
        durationMin: 5,
        eventId: 1,
        partId: 4,
        assigneeId: null,
        assistantId: null,
        scheduleId: 5,
      },
    ]
    const idMap = mapped()
    await importEventParts({} as never, db as never, idMap, 2, ARCHIVED)
    expect(created).toEqual([
      expect.objectContaining({
        name: 'Lecture',
        topic: 'Actes',
        // An archive up to 2.48 names neither.
        speakerLabel: null,
        readerLabel: null,
        eventId: 10,
        scheduleId: 50,
        templateItemId: 401,
        congregationId: 2,
      }),
    ])
    expect(idMap.get('programme-part-assignments', 6)).toBe(901)
    expect(restored).toEqual([])
  })

  it('writes a part whose schedule did not come into the event’s programme, made at the insert with the event’s status', async () => {
    files['programme-part-assignments'] = [
      {
        id: 6,
        topic: '',
        note: '',
        hasConflict: false,
        name: 'Lecture',
        section: '',
        track: '',
        order: 1,
        durationMin: null,
        eventId: 1,
        partId: null,
        assigneeId: null,
        assistantId: null,
      },
    ]
    await importEventParts({} as never, db as never, mapped(), 2, ARCHIVED)
    expect(created).toEqual([expect.objectContaining({ scheduleId: 60 })])
    expect(restored).toEqual([[10, 'programme', 2, 'released']])
  })
})

describe('importEventServiceParts', () => {
  it('writes a duty whose schedule did not come into the event’s duties schedule, never a null', async () => {
    files['programme-service-role-assignments'] = [
      {
        id: 7,
        note: '',
        hasConflict: false,
        name: 'Sono',
        eventId: 1,
        servicePartId: null,
        assigneeId: null,
        order: 3,
      },
    ]
    await importEventServiceParts({} as never, db as never, mapped(), 2, new Map())
    expect(created).toEqual([expect.objectContaining({ name: 'Sono', order: 3, scheduleId: 61 })])
    expect(restored).toEqual([[10, 'duty', 2, undefined]])
  })
})

describe('the allowed roles of a meeting item', () => {
  it('gives a reader the second slot and a duty the main one', async () => {
    files['programme-part-assignment-allowed-roles'] = [{ assignmentId: 6, roleId: 3, asKind: 'reader' }]
    files['programme-service-role-assignment-allowed-roles'] = [{ assignmentId: 7, roleId: 3 }]
    const idMap = mapped()
    idMap.set('programme-part-assignments', 6, 901)
    idMap.set('programme-service-role-assignments', 7, 902)
    await importEventPartAllowedRoles({} as never, db as never, idMap, 2)
    await importEventServicePartAllowedRoles({} as never, db as never, idMap, 2)
    expect(allowed).toEqual([
      expect.objectContaining({ data: [{ itemId: 901, roleId: 30, slot: 'second', congregationId: 2 }] }),
      expect.objectContaining({ data: [{ itemId: 902, roleId: 30, slot: 'main', congregationId: 2 }] }),
    ])
  })
})
