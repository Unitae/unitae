import { beforeEach, describe, expect, it, vi } from 'vitest'

// Schedules are written beside the items (the schedules' expand step); their own tests cover them.
vi.mock('~/features/events/server/schedules.server', () => ({
  deleteEventSchedules: vi.fn(),
  eventScheduleId: vi.fn(),
}))
vi.mock('~/features/events/server/schedule-templates.server', () => ({
  deleteTemplateScheduleTemplates: vi.fn(),
}))

vi.mock('~/shared/infra/logger.server', () => ({
  default: { info: vi.fn() },
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

vi.mock('~/features/events/server/allowed-roles.server', () => ({
  setPartAssignmentAllowedRoles: vi.fn().mockResolvedValue({ added: [], removed: [] }),
  setServicePartAssignmentAllowedRoles: vi.fn().mockResolvedValue({ added: [], removed: [] }),
}))

vi.mock('~/shared/domain/audit.server', () => ({
  audit: vi.fn(),
  auditInTransaction: vi.fn(),
  AuditAction: {
    EventCreated: 'event.created',
    PartAllowedRolesChanged: 'part.allowed_roles.changed',
    ServicePartAllowedRolesChanged: 'service_role.allowed_roles.changed',
    EventDeleted: 'event.deleted',
    EventUpdated: 'event.updated',
    ProgrammeRemoved: 'event.programme_removed',
  },
}))

const { eventScheduleId } = await import('~/features/events/server/schedules.server')
const { createFreeformEvent, updateEvent } = await import('./event-record.server')

const mockDb = {
  event: {
    create: vi.fn(),
    // What the event held before a change: whether it was changed on its own is its integration test's.
    findFirst: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  item: {
    aggregate: vi.fn(),
    create: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  // A part in one room unless a test says otherwise.
  itemRoom: {
    count: vi.fn(async () => 1),
  },
  attendance: {
    findMany: vi.fn(),
  },
  notificationEvent: {
    updateMany: vi.fn(),
  },
  $queryRaw: vi.fn(),
  eventTemplate: {
    findFirst: vi.fn(),
  },
}

const allowedRoles = await import('~/features/events/server/allowed-roles.server')
const auditModule = await import('~/shared/domain/audit.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(allowedRoles.setPartAssignmentAllowedRoles).mockResolvedValue({ added: [], removed: [] })
  vi.mocked(allowedRoles.setServicePartAssignmentAllowedRoles).mockResolvedValue({ added: [], removed: [] })
  mockDb.attendance.findMany.mockResolvedValue([])
  mockDb.notificationEvent.updateMany.mockResolvedValue({ count: 0 })
  vi.mocked(eventScheduleId).mockResolvedValue(77)
  mockDb.item.aggregate.mockResolvedValue({ _max: { order: null } })
  mockDb.item.deleteMany.mockResolvedValue({ count: 0 })
  mockDb.item.findMany.mockResolvedValue([])
})

describe('createFreeformEvent', () => {
  it('creates an event connected to the freeform system template', async () => {
    const data = {
      name: 'Reunion',
      startDate: new Date('2026-04-20'),
      endDate: new Date('2026-04-20'),
      createdById: 1,
      congregationId: 10,
    }
    mockDb.eventTemplate.findFirst.mockResolvedValue({ id: 99, key: 'freeform' })
    const expected = { id: 1, ...data }
    mockDb.event.create.mockResolvedValue(expected)

    const result = await createFreeformEvent(mockDb as never, data)

    expect(result).toEqual(expected)
    expect(mockDb.eventTemplate.findFirst).toHaveBeenCalledWith({
      where: { key: 'freeform', congregationId: 10 },
    })
    expect(mockDb.event.create).toHaveBeenCalledWith({
      data: {
        ...data,
        templateId: 99,
      },
    })
  })

  it('records who created the event in the audit trail', async () => {
    const data = {
      name: 'Nettoyage',
      startDate: new Date('2027-01-16T13:00:00Z'),
      endDate: new Date('2027-01-16T16:00:00Z'),
      createdById: 42,
      congregationId: 10,
    }
    mockDb.eventTemplate.findFirst.mockResolvedValue({ id: 99, key: 'freeform' })
    mockDb.event.create.mockResolvedValue({ id: 555, ...data })

    await createFreeformEvent(mockDb as never, data)

    expect(vi.mocked(auditModule.auditInTransaction).mock.calls.at(-1)?.[1]).toEqual(
      expect.objectContaining({
        action: 'event.created',
        actorId: 42,
        congregationId: 10,
        entityType: 'Event',
        entityId: 555,
      }),
    )
  })

  // Fail loudly when the freeform template is missing rather than writing a
  // templateless event that would silently disappear from every
  // `template.key`-filtered query.
  it('throws NotFoundError when the freeform system template is missing', async () => {
    const data = {
      name: 'Reunion',
      startDate: new Date('2026-04-20'),
      endDate: new Date('2026-04-20'),
      createdById: 1,
      congregationId: 10,
    }
    mockDb.eventTemplate.findFirst.mockResolvedValue(null)

    await expect(createFreeformEvent(mockDb as never, data)).rejects.toThrow('Freeform template')
    expect(mockDb.event.create).not.toHaveBeenCalled()
  })
})

describe('updateEvent', () => {
  it('updates an event with the typed field subset using compound key', async () => {
    const data = { name: 'Assemblee', startDate: new Date('2026-05-10T18:00:00Z') }
    const expected = { id: 2, ...data }
    mockDb.event.update.mockResolvedValue(expected)

    const result = await updateEvent(mockDb as never, 2, 10, data, 99)

    expect(result).toEqual(expected)
    expect(mockDb.event.update).toHaveBeenCalledWith({
      where: { id_congregationId: { id: 2, congregationId: 10 } },
      data,
    })
  })

  // A meeting created ahead that someone moves for one week is theirs now: the template's « Déplacer les évènements
  // à venir » never sends it back, and the recurring-events job's clean-ups leave it alone.
  it('makes whoever moves a meeting the job created its author, and leaves an author in place', async () => {
    mockDb.event.update.mockResolvedValue({ id: 2 })

    await updateEvent(mockDb as never, 2, 10, { startDate: new Date('2026-11-17T18:00:00Z') }, 99)

    expect(mockDb.event.updateMany).toHaveBeenCalledWith({
      where: { id: 2, congregationId: 10, origin: 'job' },
      data: { origin: 'manual', createdById: 99 },
    })
  })

  it('leaves the author alone when only the name changes', async () => {
    mockDb.event.update.mockResolvedValue({ id: 2 })

    await updateEvent(mockDb as never, 2, 10, { name: 'Visite du responsable de circonscription' }, 99)

    expect(mockDb.event.updateMany).not.toHaveBeenCalled()
  })

  it('accepts a partial subset — missing optional fields are simply not passed through', async () => {
    // Prisma treats `undefined` in the data object as "do not touch this
    // column", so a partial update with just `name` must not clobber
    // startDate/endDate. Assert the exact data shape we forward.
    mockDb.event.update.mockResolvedValue({ id: 2, name: 'Just the name' })

    await updateEvent(mockDb as never, 2, 10, { name: 'Just the name' }, 99)

    expect(mockDb.event.update).toHaveBeenCalledWith({
      where: { id_congregationId: { id: 2, congregationId: 10 } },
      data: { name: 'Just the name' },
    })
  })

  it('writes an EventUpdated audit row with the changed field names as metadata', async () => {
    const startDate = new Date('2026-05-10T18:00:00Z')
    mockDb.event.update.mockResolvedValue({ id: 2, name: 'X', startDate })

    await updateEvent(mockDb as never, 2, 10, { name: 'X', startDate }, 99)

    // Field NAMES only (not values) — enough for forensics ("who touched
    // startDate on Aug 3") without ballooning audit-log volume.
    expect(vi.mocked(auditModule.audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'event.updated',
        congregationId: 10,
        actorId: 99,
        entityType: 'Event',
        entityId: 2,
        metadata: { fields: ['name', 'startDate'] },
      }),
    )
  })
})
