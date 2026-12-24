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
const { addPartAssignment, updatePartAssignment, deletePartAssignment } = await import('./event-parts.server')
const { setPartAssignmentAllowedRoles } = await import('~/features/events/server/allowed-roles.server')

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

describe('addPartAssignment', () => {
  it('creates a part assignment', async () => {
    const data = {
      eventId: 1,
      name: 'Discours',
      section: 'main',
      track: 'A',
      order: 1,
      durationMin: 30,
      allowExternalSpeaker: false,
      allowedSpeakerRoleIds: [],
      allowedReaderRoleIds: [],
      congregationId: 10,
    }
    const { allowedSpeakerRoleIds: _s, allowedReaderRoleIds: _r, ...createData } = data
    const expected = { id: 1, ...createData, scheduleId: 77 }
    mockDb.item.create.mockResolvedValue(expected)

    const result = await addPartAssignment(mockDb as never, data, 99)

    expect(result).toEqual(expected)
    expect(mockDb.item.create).toHaveBeenCalledWith({ data: { ...createData, scheduleId: 77 } })
  })

  it('writes the chosen preset onto the assignment', async () => {
    mockDb.item.create.mockResolvedValue({ id: 1 })

    await addPartAssignment(
      mockDb as never,
      {
        eventId: 1,
        name: '1re partie',
        section: 'Appliquons-nous au ministère',
        track: '',
        order: 5,
        durationMin: null,
        allowExternalSpeaker: false,
        // 4242 is a sentinel: far from any array index, so a pass-through
        // cannot be confused with a coincidental value.
        presetId: 4242,
        allowedSpeakerRoleIds: [],
        allowedReaderRoleIds: [],
        congregationId: 10,
      },
      99,
    )

    expect(mockDb.item.create.mock.calls[0][0].data.presetId).toBe(4242)
  })

  it('writes a null preset when the part has no kind', async () => {
    // The ministry parts and songs legitimately have none.
    mockDb.item.create.mockResolvedValue({ id: 1 })

    await addPartAssignment(
      mockDb as never,
      {
        eventId: 1,
        name: 'Cantique',
        section: '',
        track: '',
        order: 8,
        durationMin: 5,
        allowExternalSpeaker: false,
        presetId: null,
        allowedSpeakerRoleIds: [],
        allowedReaderRoleIds: [],
        congregationId: 10,
      },
      99,
    )

    expect(mockDb.item.create.mock.calls[0][0].data.presetId).toBeNull()
  })

  it('passes speakerLabel and readerLabel to create when supplied (Layer 5)', async () => {
    mockDb.item.create.mockResolvedValue({ id: 1 })

    await addPartAssignment(
      mockDb as never,
      {
        eventId: 1,
        name: 'Bible reading',
        section: 'main',
        track: 'A',
        order: 1,
        durationMin: 5,
        allowExternalSpeaker: false,
        speakerLabel: 'STUDENT-SENTINEL',
        readerLabel: 'HOUSEHOLDER-SENTINEL',
        allowedSpeakerRoleIds: [],
        allowedReaderRoleIds: [],
        congregationId: 10,
      },
      99,
    )

    expect(mockDb.item.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ speakerLabel: 'STUDENT-SENTINEL', readerLabel: 'HOUSEHOLDER-SENTINEL' }),
    })
  })
})

describe('updatePartAssignment preset', () => {
  it('changes the kind of an existing assignment', async () => {
    // Load-bearing: "1re partie" is a demonstration one week and a talk the
    // next, so the kind must be settable per event, not only per template.
    mockDb.item.update.mockResolvedValue({ id: 3 })

    await updatePartAssignment(
      mockDb as never,
      3,
      {
        name: '1re partie',
        section: 'Appliquons-nous au ministère',
        track: '',
        order: 5,
        durationMin: null,
        allowExternalSpeaker: false,
        presetId: 4242,
        allowedSpeakerRoleIds: [],
        allowedReaderRoleIds: [],
      },
      10,
      99,
    )

    expect(mockDb.item.update.mock.calls[0][0].data.presetId).toBe(4242)
  })

  it('clears the kind back to none', async () => {
    mockDb.item.update.mockResolvedValue({ id: 3 })

    await updatePartAssignment(
      mockDb as never,
      3,
      {
        name: '1re partie',
        section: '',
        track: '',
        order: 5,
        durationMin: null,
        allowExternalSpeaker: false,
        presetId: null,
        allowedSpeakerRoleIds: [],
        allowedReaderRoleIds: [],
      },
      10,
      99,
    )

    expect(mockDb.item.update.mock.calls[0][0].data.presetId).toBeNull()
  })
})

describe('deletePartAssignment', () => {
  it('deletes a part assignment using compound key', async () => {
    mockDb.item.delete.mockResolvedValue({ id: 5 })

    const result = await deletePartAssignment(mockDb as never, 5, 10)

    expect(result).toEqual({ id: 5 })
    expect(mockDb.item.delete).toHaveBeenCalledWith({
      where: { id_congregationId: { id: 5, congregationId: 10 } },
    })
  })
})

describe('updatePartAssignment', () => {
  it('passes speakerLabel and readerLabel to the update when supplied (Layer 5)', async () => {
    mockDb.item.update.mockResolvedValue({ id: 5 })

    await updatePartAssignment(
      mockDb as never,
      5,
      {
        name: 'Bible reading',
        section: 'main',
        track: 'A',
        order: 1,
        durationMin: 5,
        allowExternalSpeaker: false,
        speakerLabel: 'STUDENT-SENTINEL',
        readerLabel: 'HOUSEHOLDER-SENTINEL',
        allowedSpeakerRoleIds: [],
        allowedReaderRoleIds: [],
      },
      10,
      99,
    )

    expect(mockDb.item.update).toHaveBeenCalledWith({
      where: { id_congregationId: { id: 5, congregationId: 10 } },
      data: expect.objectContaining({ speakerLabel: 'STUDENT-SENTINEL', readerLabel: 'HOUSEHOLDER-SENTINEL' }),
    })
  })
})

describe('part allowed roles the form did not manage', () => {
  // With a kind selected the part form hides its role pickers, so the intent
  // sends nothing for them. Writing an empty selection there would delete the
  // part's own rows — the very rows the kind falls back to when it restricts
  // nobody.
  it('leaves both slots untouched when the caller omits them', async () => {
    mockDb.item.update.mockResolvedValue({ id: 5 })

    await updatePartAssignment(
      mockDb as never,
      5,
      {
        name: 'Discours public',
        section: 'main',
        track: 'A',
        order: 1,
        durationMin: 30,
        allowExternalSpeaker: false,
        presetId: 55,
      },
      10,
      99,
    )

    expect(setPartAssignmentAllowedRoles).not.toHaveBeenCalled()
  })

  it('still writes the slots the caller does supply', async () => {
    mockDb.item.update.mockResolvedValue({ id: 5 })

    await updatePartAssignment(
      mockDb as never,
      5,
      {
        name: 'Discours public',
        section: 'main',
        track: 'A',
        order: 1,
        durationMin: 30,
        allowExternalSpeaker: false,
        allowedSpeakerRoleIds: [7],
        allowedReaderRoleIds: [],
      },
      10,
      99,
    )

    expect(setPartAssignmentAllowedRoles).toHaveBeenCalledWith(mockDb, 5, 'speaker', [7], 10)
    expect(setPartAssignmentAllowedRoles).toHaveBeenCalledWith(mockDb, 5, 'reader', [], 10)
  })

  it('does not write either slot on create when the caller omits them', async () => {
    mockDb.item.create.mockResolvedValue({ id: 6 })

    await addPartAssignment(
      mockDb as never,
      {
        eventId: 1,
        name: 'Discours public',
        section: 'main',
        track: 'A',
        order: 1,
        durationMin: 30,
        allowExternalSpeaker: false,
        presetId: 55,
        congregationId: 10,
      },
      99,
    )

    expect(setPartAssignmentAllowedRoles).not.toHaveBeenCalled()
  })
})

describe('addPartAssignment audit firing', () => {
  it('fires PartAllowedRolesChanged when role lists change', async () => {
    mockDb.item.create.mockResolvedValue({ id: 100 })
    vi.mocked(allowedRoles.setPartAssignmentAllowedRoles).mockResolvedValueOnce({ added: [5], removed: [] })
    vi.mocked(allowedRoles.setPartAssignmentAllowedRoles).mockResolvedValueOnce({ added: [], removed: [] })

    await addPartAssignment(
      mockDb as never,
      {
        eventId: 1,
        name: 'Discours',
        section: '',
        track: '',
        order: 1,
        durationMin: 30,
        allowExternalSpeaker: false,
        allowedSpeakerRoleIds: [5],
        allowedReaderRoleIds: [],
        congregationId: 10,
      },
      42,
    )

    expect(vi.mocked(auditModule.audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'part.allowed_roles.changed',
        entityType: 'Item',
        entityId: 100,
        actorId: 42,
      }),
    )
  })

  it('does not fire audit when role lists do not change', async () => {
    mockDb.item.create.mockResolvedValue({ id: 100 })
    vi.mocked(allowedRoles.setPartAssignmentAllowedRoles).mockResolvedValue({ added: [], removed: [] })

    await addPartAssignment(
      mockDb as never,
      {
        eventId: 1,
        name: 'Discours',
        section: '',
        track: '',
        order: 1,
        durationMin: 30,
        allowExternalSpeaker: false,
        allowedSpeakerRoleIds: [],
        allowedReaderRoleIds: [],
        congregationId: 10,
      },
      42,
    )

    expect(vi.mocked(auditModule.audit)).not.toHaveBeenCalled()
  })
})
