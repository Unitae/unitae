import { describe, expect, it, vi } from 'vitest'

// The editor's rights over the schedules its intents write: a service intent names its duties schedule (a meeting may
// hold several), the posted one for an add, the item's own for an update or a delete; that schedule alone is asked.

vi.mock('~/features/events/server/schedule-rights.server', () => ({
  canFillSchedule: vi.fn(
    (
      _db: unknown,
      _can: unknown,
      _user: number,
      _event: unknown,
      kind: string,
      _c: number,
      scheduleId?: number | null,
    ) => {
      return Promise.resolve(kind !== 'service' || scheduleId === 7)
    },
  ),
}))

// The schedules the caller may change the structure of (« Gérer » or their template's responsible): 1 (the programme)
// and 7 (a duties schedule), never 8.
vi.mock('~/features/events/server/schedule-changes.server', () => ({
  changeableScheduleIds: (_db: unknown, _can: unknown, _user: number, ids: number[]) =>
    Promise.resolve(new Set(ids.filter(id => state.changeable.includes(id)))),
}))
const state = vi.hoisted(() => ({ changeable: [1, 7] as number[] }))

const { changesWhatIntentWrites, fillsWhatIntentWrites, serviceScheduleNamed, writesItems } = await import(
  './_edit-event-rights.server'
)

const db = {
  schedule: {
    findFirst: () => Promise.resolve({ id: 7 }),
    findMany: () =>
      Promise.resolve([
        { id: 1, kind: 'programme' },
        { id: 7, kind: 'duty' },
        { id: 8, kind: 'duty' },
      ]),
  },
  // Item 90 carries no schedule (written before schedules): the first duties schedule's.
  item: {
    findFirst: ({ where }: { where: { id: number } }) =>
      Promise.resolve(
        where.id === 70
          ? { scheduleId: 7, eventId: 40 }
          : where.id === 80
            ? { scheduleId: 8, eventId: 40 }
            : where.id === 90
              ? { scheduleId: null, eventId: 40 }
              : null,
      ),
  },
} as never
const checks = {
  itemInEvent: (_kind: string, { itemId }: { itemId?: string }) =>
    Promise.resolve(['70', '80', '90'].includes(itemId ?? '') ? Number(itemId) : null),
}
const form = (fields: Record<string, string>) => {
  const formData = new FormData()
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  return formData
}

describe('serviceScheduleNamed', () => {
  it('reads the posted schedule of an add, and the item’s own for an update or a delete', async () => {
    const named = (fields: Record<string, string>) =>
      serviceScheduleNamed(db, fields.intent ?? null, form(fields), checks, 1)
    expect(await named({ intent: 'add-service', scheduleId: '7' })).toBe(7)
    expect(await named({ intent: 'add-service', scheduleId: 'abc' })).toBeNull()
    expect(await named({ intent: 'update-service', serviceItemId: '80' })).toBe(8)
    expect(await named({ intent: 'delete-service', serviceItemId: '70' })).toBe(7)
    expect(await named({ intent: 'update-service', serviceItemId: '90' })).toBe(7)
    // An item of another event, and an intent writing no service, name none.
    expect(await named({ intent: 'update-service', serviceItemId: '99' })).toBeNull()
    expect(await named({ intent: 'add-part', scheduleId: '7' })).toBeNull()
  })
})

describe('fillsWhatIntentWrites', () => {
  const fills = (fields: Record<string, string>) =>
    fillsWhatIntentWrites(
      db,
      () => false,
      { userId: 3, congregationId: 1 },
      { id: 40, templateId: 2 },
      { intent: fields.intent ?? null, formData: form(fields) },
      checks,
    )

  it('asks for the schedule a service intent names, and nothing more of a part', async () => {
    expect(await fills({ intent: 'update-service', serviceItemId: '70' })).toBe(true)
    expect(await fills({ intent: 'update-service', serviceItemId: '80' })).toBe(false)
    // A part is asked of its kind (the mock lets any part through).
    expect(await fills({ intent: 'add-part' })).toBe(true)
  })

  it('lets through an intent writing no schedule, and refuses a service naming none', async () => {
    expect(await fills({ intent: 'update-event' })).toBe(true)
    expect(await fills({ intent: 'add-service' })).toBe(false)
  })
})

// Adding, editing or deleting an item changes its schedule's structure (D38, D54): « Gérer »'s or that schedule's
// template responsible's, never the event's right nor assigning alone.
describe('changesWhatIntentWrites', () => {
  const changes = (fields: Record<string, string>) =>
    changesWhatIntentWrites(
      db,
      () => false,
      { userId: 3, congregationId: 1 },
      { id: 40, templateId: 2 },
      { intent: fields.intent ?? null, formData: form(fields) },
      checks,
    )

  it('asks for the programme of a part intent, and the named duties schedule of a service intent', async () => {
    expect(await changes({ intent: 'add-part' })).toBe(true)
    expect(await changes({ intent: 'update-service', serviceItemId: '70' })).toBe(true)
    expect(await changes({ intent: 'update-service', serviceItemId: '80' })).toBe(false)
    state.changeable = [7]
    expect(await changes({ intent: 'delete-part' })).toBe(false)
    state.changeable = [1, 7]
  })

  it('asks for every duties schedule when a service intent names none, and nothing of the event’s own fields', async () => {
    expect(await changes({ intent: 'add-service' })).toBe(false)
    state.changeable = [1, 7, 8]
    expect(await changes({ intent: 'add-service' })).toBe(true)
    state.changeable = [1, 7]
    expect(await changes({ intent: 'update-event' })).toBe(true)
  })
})

describe('writesItems', () => {
  // The event's own fields ask for the event's right, in the route: never let through here.
  it('refuses an intent writing no item', async () => {
    expect(
      await writesItems(
        db,
        () => true,
        { userId: 3, congregationId: 1 },
        { id: 40, templateId: 2 },
        { intent: 'update-event', formData: form({ intent: 'update-event' }) },
        checks,
      ),
    ).toBe(false)
  })
})
