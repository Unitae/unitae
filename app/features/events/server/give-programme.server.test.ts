import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TemplateWithRelations } from './give-programme.server'

// Schedules are written beside the items (the schedules' expand step); their own tests cover them.
vi.mock('~/features/events/server/schedules.server', () => ({
  attachEventItems: vi.fn(),
  deleteEventSchedules: vi.fn(),
  eventScheduleId: vi.fn(),
  eventScheduleOfTemplate: vi.fn(),
  eventSchedulesOf: vi.fn(),
  setEventSchedulesStatus: vi.fn(),
}))
vi.mock('~/features/events/server/schedule-templates.server', () => ({
  deleteTemplateScheduleTemplates: vi.fn(),
  syncTemplateScheduleTemplates: vi.fn(),
}))

const auditInTransaction = vi.fn()
vi.mock('~/shared/domain/audit.server', () => ({
  AuditAction: { EventCreated: 'event.created' },
  auditInTransaction: (...args: unknown[]) => auditInTransaction(...args),
}))

const { eventScheduleId, eventScheduleOfTemplate, eventSchedulesOf } = await import(
  '~/features/events/server/schedules.server'
)
const { giveProgramme, writeKindSchedules } = await import('./give-programme.server')

const db = {
  event: { updateMany: vi.fn() },
  item: { create: vi.fn() },
  schedule: { count: vi.fn().mockResolvedValue(0) },
  itemAllowedRole: { createMany: vi.fn() },
  templateItem: { findMany: vi.fn() },
}

const CTX = { congregationId: 7, timezone: 'Europe/Paris', actorId: 42 }
const TEMPLATE: TemplateWithRelations = {
  id: 270,
  name: 'Réunion de semaine',
  weekDay: 4,
  startTime: '19:00',
  wholeDays: false,
  durationDays: 1,
  endTime: '20:45',
  parts: [
    {
      // The old row's page id is 11; the item it copies is 900 (the one the copy must point at).
      id: 11,
      templateItemId: 900,
      name: 'Discours',
      section: 'Joyaux',
      track: '',
      trackOrder: null,
      order: 1,
      durationMin: 10,
      allowExternalSpeaker: false,
      speakerLabel: null,
      readerLabel: null,
      presetId: 3,
      templateId: 270,
      scheduleTemplateId: null,
      allowedRoles: [
        { roleId: 5, asKind: 'speaker' },
        { roleId: 6, asKind: 'reader' },
      ],
    },
  ],
  // The duty's template item allows a group and not a text (D61).
  serviceParts: [
    {
      id: 21,
      templateItemId: 901,
      name: 'Accueil',
      key: 'reception',
      order: 20,
      templateId: 270,
      scheduleTemplateId: null,
      presetId: null,
      allowsGroup: true,
      allowsText: false,
      allowedRoles: [],
    },
  ],
}

beforeEach(() => {
  vi.resetAllMocks()
  // The programme's schedule is 77, the duties' 78: each item lands in the schedule of its kind.
  // A template's services go into a duties schedule of its own (user, 2026-11-27): one here.
  vi.mocked(eventScheduleId).mockResolvedValue(78)
  vi.mocked(eventScheduleOfTemplate).mockResolvedValue(78)
  vi.mocked(eventSchedulesOf).mockImplementation(async (_db, _eventId, kinds) => ({
    programme: kinds.includes('programme') ? 77 : null,
    duty: kinds.includes('duty') ? 78 : null,
  }))
  db.item.create.mockResolvedValueOnce({ id: 700 }).mockResolvedValueOnce({ id: 800 })
  db.templateItem.findMany.mockResolvedValue([])
})

describe('giveProgramme', () => {
  it('copies the template’s parts and services onto the event, with who may take them', async () => {
    const created = await giveProgramme(db as never, TEMPLATE, 55, '2026-11-19', CTX)

    expect(created).toEqual({ id: 55, templateId: 270, day: '2026-11-19' })
    expect(db.item.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        eventId: 55,
        scheduleId: 77,
        templateItemId: 900,
        name: 'Discours',
        section: 'Joyaux',
        presetId: 3,
        congregationId: 7,
      },
    })
    expect(db.itemAllowedRole.createMany.mock.calls[0]?.[0]).toMatchObject({
      data: [
        { itemId: 700, roleId: 5, slot: 'main', congregationId: 7 },
        { itemId: 700, roleId: 6, slot: 'second', congregationId: 7 },
      ],
    })
    expect(db.item.create.mock.calls[1]?.[0]).toMatchObject({
      data: { eventId: 55, scheduleId: 78, templateItemId: 901, name: 'Accueil', order: 20, congregationId: 7 },
    })
  })

  it('copies whether each duty may go to a group or to free text from its template item (D61)', async () => {
    await giveProgramme(db as never, TEMPLATE, 55, '2026-11-19', CTX)

    expect(db.item.create.mock.calls[1]?.[0]).toMatchObject({
      data: { templateItemId: 901, allowsGroup: true, allowsText: false },
    })
  })

  it('says in the audit trail when the meeting already existed', async () => {
    await giveProgramme(db as never, TEMPLATE, 55, '2026-11-19', CTX, { reused: true })

    expect(auditInTransaction.mock.calls[0]?.[1]).toMatchObject({
      action: 'event.created',
      entityId: 55,
      actorId: 42,
      metadata: { templateId: 270, day: '2026-11-19', reused: true },
    })
  })

  // D71: whoever gives them, the event says it received its kind's schedules, so the job never refills it.
  it('records when the event received its kind’s schedules', async () => {
    await giveProgramme(db as never, TEMPLATE, 55, '2026-11-19', CTX)

    expect(db.event.updateMany).toHaveBeenCalledWith({
      where: { id: 55, congregationId: 7 },
      data: { schedulesGivenAt: expect.any(Date) },
    })
  })
})

describe('writeKindSchedules', () => {
  // What the recurring-events job writes (giveKindSchedules): the same schedules, the same record that they were given.
  it('writes the kind’s schedules and records when the event received them', async () => {
    await writeKindSchedules(db as never, TEMPLATE, 55, 7)

    expect(vi.mocked(eventSchedulesOf).mock.calls[0]?.slice(1, 4)).toEqual([55, ['programme'], 7])
    expect(db.event.updateMany).toHaveBeenCalledWith({
      where: { id: 55, congregationId: 7 },
      data: { schedulesGivenAt: expect.any(Date) },
    })
  })
})
