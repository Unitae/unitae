import { beforeEach, describe, expect, it, vi } from 'vitest'

// The meeting items of an archive: restored straight onto items of their event, filed in the schedule the archive names
// when it came, and returned as unattached otherwise for settleImportedSchedules to file.

const files: Record<string, unknown[]> = {}
vi.mock('./ndjson-archive', () => ({
  readNdjsonFile: (_zip: unknown, name: string) => Promise.resolve(files[name] ?? []),
  fallbackServiceOrders: () => new Map<number, number>(),
}))
vi.mock('./import-meeting-rooms.server', () => ({ carriesMeetingRooms: () => false }))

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
})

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
    const unattached = await importEventParts({} as never, db as never, idMap, 2)
    expect(created).toEqual([
      expect.objectContaining({
        name: 'Lecture',
        topic: 'Actes',
        eventId: 10,
        scheduleId: 50,
        templateItemId: 401,
        congregationId: 2,
      }),
    ])
    expect(idMap.get('programme-part-assignments', 6)).toBe(901)
    expect(unattached).toEqual([])
  })

  it('returns a part whose schedule did not come, for the restore to attach', async () => {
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
    const unattached = await importEventParts({} as never, db as never, mapped(), 2)
    expect(created).toEqual([expect.objectContaining({ scheduleId: null })])
    expect(unattached).toEqual([{ itemId: 901, eventId: 10, kind: 'programme' }])
  })
})

describe('importEventServiceParts', () => {
  it('returns a duty whose schedule did not come as a duty of its event', async () => {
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
    const unattached = await importEventServiceParts({} as never, db as never, mapped(), 2)
    expect(created).toEqual([expect.objectContaining({ name: 'Sono', order: 3, scheduleId: null })])
    expect(unattached).toEqual([{ itemId: 901, eventId: 10, kind: 'duty' }])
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
