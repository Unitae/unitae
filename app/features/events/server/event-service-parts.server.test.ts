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
const { addServicePartAssignment, deleteServicePartAssignment } = await import('./event-service-parts.server')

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
    findMany: vi.fn(),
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
  mockDb.notificationEvent.findMany.mockResolvedValue([])
  vi.mocked(eventScheduleId).mockResolvedValue(77)
  mockDb.item.aggregate.mockResolvedValue({ _max: { order: null } })
  mockDb.item.deleteMany.mockResolvedValue({ count: 0 })
  mockDb.item.findMany.mockResolvedValue([])
})

describe('addServicePartAssignment', () => {
  it('creates a service role assignment', async () => {
    const data = { eventId: 1, name: 'Son', allowedRoleIds: [], congregationId: 10 }
    const { allowedRoleIds: _a, ...createData } = data
    const expected = { id: 1, ...createData, scheduleId: 77 }
    mockDb.item.create.mockResolvedValue(expected)

    const result = await addServicePartAssignment(mockDb as never, data, 99)

    expect(result).toEqual(expected)
    expect(mockDb.item.create).toHaveBeenCalledWith({ data: { ...createData, order: 0, scheduleId: 77 } })
  })

  it('puts the service after the ones the event has', async () => {
    mockDb.item.aggregate.mockResolvedValue({ _max: { order: 10 } })
    mockDb.item.create.mockResolvedValue({ id: 2 })

    await addServicePartAssignment(
      mockDb as never,
      { eventId: 1, name: 'Micros', allowedRoleIds: [], congregationId: 10 },
      99,
    )

    // The last of this event's services, not of the congregation's.
    expect(mockDb.item.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId: 1, congregationId: 10, AND: [{ schedule: { kind: 'duty' } }] },
      }),
    )
    expect(mockDb.item.create).toHaveBeenCalledWith({
      data: { eventId: 1, name: 'Micros', congregationId: 10, order: 15, scheduleId: 77 },
    })
  })
})

describe('deleteServicePartAssignment', () => {
  it('deletes a service role assignment using compound key', async () => {
    mockDb.item.delete.mockResolvedValue({ id: 8 })

    const result = await deleteServicePartAssignment(mockDb as never, 8, 10)

    expect(result).toEqual({ id: 8 })
    expect(mockDb.item.delete).toHaveBeenCalledWith({
      where: { id_congregationId: { id: 8, congregationId: 10 } },
    })
  })
})

describe('addServicePartAssignment audit firing', () => {
  it('fires ServicePartAllowedRolesChanged when role list changes', async () => {
    mockDb.item.create.mockResolvedValue({ id: 200 })
    vi.mocked(allowedRoles.setServicePartAssignmentAllowedRoles).mockResolvedValueOnce({ added: [7], removed: [] })

    await addServicePartAssignment(
      mockDb as never,
      { eventId: 1, name: 'Son', allowedRoleIds: [7], congregationId: 10 },
      42,
    )

    expect(vi.mocked(auditModule.audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'service_role.allowed_roles.changed',
        entityType: 'Item',
        entityId: 200,
        actorId: 42,
      }),
    )
  })

  it('does not fire audit when role list does not change', async () => {
    mockDb.item.create.mockResolvedValue({ id: 200 })
    vi.mocked(allowedRoles.setServicePartAssignmentAllowedRoles).mockResolvedValue({ added: [], removed: [] })

    await addServicePartAssignment(
      mockDb as never,
      { eventId: 1, name: 'Son', allowedRoleIds: [], congregationId: 10 },
      42,
    )

    expect(vi.mocked(auditModule.audit)).not.toHaveBeenCalled()
  })
})
