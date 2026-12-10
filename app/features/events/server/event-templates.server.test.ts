import { beforeEach, describe, expect, it, vi } from 'vitest'

// Schedules are written beside the items (the schedules' expand step); their own tests cover them.
// Everyone, for a kind and its repetitions: who they are for has its own tests (audience-copies.integration.test.ts).
vi.mock('~/features/events/server/event-audience.server', () => ({
  kindHasPrivate: () => Promise.resolve(false),
}))
vi.mock('~/features/events/server/schedules.server', () => ({
  deleteEventSchedules: vi.fn(),
  eventScheduleId: vi.fn(),
}))
vi.mock('~/features/events/server/schedule-templates.server', () => ({
  deleteTemplateScheduleTemplates: vi.fn(),
}))

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    eventTemplate: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn() },
    event: { count: vi.fn() },
    congregation: { findFirstOrThrow: vi.fn(() => Promise.resolve({ timezone: 'Europe/Paris' })) },
    $queryRaw: vi.fn(() => Promise.resolve([])),
    // The responsible goes on the kind's schedule template of its scope.
    eventKindScheduleTemplate: { findFirst: vi.fn() },
    scheduleTemplate: { update: vi.fn() },
    role: { findMany: vi.fn() },
  },
}))

vi.mock('~/features/events/server/allowed-roles.server', () => ({
  setTemplatePartAllowedRoles: vi.fn().mockResolvedValue({ added: [], removed: [] }),
  setTemplateServicePartAllowedRoles: vi.fn().mockResolvedValue({ added: [], removed: [] }),
}))

vi.mock('~/shared/domain/audit.server', () => ({
  audit: vi.fn(),
  AuditAction: {
    PartAllowedRolesChanged: 'part.allowed_roles.changed',
    ServicePartAllowedRolesChanged: 'service_role.allowed_roles.changed',
    TemplateUpdated: 'event_template.updated',
    TemplateDeleted: 'event_template.deleted',
  },
}))

const { getTemplates, getTemplateById, updateTemplate } = await import('./event-templates.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')
const allowedRoles = await import('~/features/events/server/allowed-roles.server')
const auditModule = await import('~/shared/domain/audit.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(allowedRoles.setTemplatePartAllowedRoles).mockResolvedValue({ added: [], removed: [] })
  vi.mocked(allowedRoles.setTemplateServicePartAllowedRoles).mockResolvedValue({ added: [], removed: [] })
})

describe('getTemplates', () => {
  it('reads each type’s own responsible role, never its schedule templates’ ones', async () => {
    const rows = [
      {
        id: 1,
        name: 'Semaine',
        key: 'midweek',
        _count: { events: 4 },
        scheduleTemplates: [],
        responsibleRole: { id: 3, key: null, name: 'Coordinateur' },
      },
    ]
    vi.mocked(db.eventTemplate.findMany).mockResolvedValue(rows as never)

    // Its counts of events; its items are those of its schedule templates (withProgrammeCounts).
    expect(await getTemplates(db, 1)).toEqual([
      {
        id: 1,
        name: 'Semaine',
        key: 'midweek',
        _count: { events: 4 },
        scheduleTemplates: [],
        responsibleRole: { id: 3, key: null, name: 'Coordinateur' },
      },
    ])
    const query = vi.mocked(db.eventTemplate.findMany).mock.calls[0]?.[0] as {
      include: { responsibleRole: unknown; scheduleTemplates: { select: { scheduleTemplate: { select: object } } } }
    }
    expect(query.include.responsibleRole).toEqual({ select: { id: true, key: true, name: true } })
    expect(query.include.scheduleTemplates.select.scheduleTemplate.select).not.toHaveProperty('responsibleRole')
  })
})

describe('getTemplateById', () => {
  it('returns a template with its parts and duties, read through its schedule templates', async () => {
    const fakeTemplate = { id: 1, name: 'Réunion de semaine', scheduleTemplates: [] }
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(fakeTemplate as never)

    const result = await getTemplateById(db, 1, 1)
    expect(result).toEqual({ id: 1, name: 'Réunion de semaine', parts: [], serviceParts: [] })
  })

  it('returns null when template not found', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(null as never)

    const result = await getTemplateById(db, 999, 1)
    expect(result).toBeNull()
  })

  // A type holds no responsibles of its own apart from the kind's own responsible: its schedule templates carry theirs.
  it('reads no old type-level responsibles', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(null as never)

    await getTemplateById(db, 1, 1)

    const args = vi.mocked(db.eventTemplate.findFirst).mock.calls[0][0]
    expect(args?.include).not.toHaveProperty('responsibles')
  })
})

describe('updateTemplate', () => {
  it('updates template name', async () => {
    const updated = { id: 1, name: 'Updated Name' }
    vi.mocked(db.eventTemplate.update).mockResolvedValue(updated as never)

    const result = await updateTemplate(db, 1, { name: 'Updated Name' }, 1, 9)
    expect(result).toEqual(updated)
  })

  it('updates the colour when provided', async () => {
    vi.mocked(db.eventTemplate.update).mockResolvedValue({ id: 1 } as never)

    await updateTemplate(db, 1, { name: 'Réunion', color: '#ff00aa' }, 1, 9)

    const call = vi.mocked(db.eventTemplate.update).mock.calls[0]
    expect((call[0] as { data: { color: string } }).data.color).toBe('#ff00aa')
  })

  it('saves how the template counts in attendance', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue({ key: 'midweek-meeting', attendanceKind: 'none' } as never)
    vi.mocked(db.eventTemplate.update).mockResolvedValue({ id: 1 } as never)

    await updateTemplate(db, 1, { attendanceKind: 'midweek' }, 1, 9)

    const call = vi.mocked(db.eventTemplate.update).mock.calls[0]
    expect((call[0] as { data: Record<string, unknown> }).data).toEqual({ attendanceKind: 'midweek' })
  })

  it('never lets a system template count attendance', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue({ key: 'freeform', attendanceKind: 'none' } as never)

    const result = await updateTemplate(db, 1, { attendanceKind: 'weekend' }, 1, 9)

    expect(result).toBeNull()
    expect(db.eventTemplate.update).not.toHaveBeenCalled()
  })

  // System templates back domain concepts — createFreeformEvent looks them up
  // by `key`, so renaming or restructuring them from the settings UI would
  // silently break the feature. The server enforces that even if the form
  // POSTs a full payload, only the colour lands on the row.
  it('only writes the colour on system templates', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue({ key: 'freeform' } as never)
    vi.mocked(db.eventTemplate.update).mockResolvedValue({ id: 1 } as never)

    await updateTemplate(db, 1, { name: 'Nope', color: '#abcdef', attendanceKind: 'weekend' }, 1, 9)

    const call = vi.mocked(db.eventTemplate.update).mock.calls[0]
    const written = (call[0] as { data: Record<string, unknown> }).data
    expect(written).toEqual({ color: '#abcdef' })
  })

  it('skips the update entirely on system templates when nothing but ignored fields is passed', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue({ key: 'freeform' } as never)

    await updateTemplate(db, 1, { name: 'Nope', attendanceKind: 'weekend' }, 1, 9)

    expect(db.eventTemplate.update).not.toHaveBeenCalled()
    expect(auditModule.audit).not.toHaveBeenCalled()
  })

  it('writes nothing when the fields hold what is saved', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue({
      key: 'midweek',
      name: 'Réunion',
      color: '#ff00aa',
    } as never)

    const result = await updateTemplate(db, 1, { name: 'Réunion', color: '#ff00aa' }, 1, 9)

    expect(result).toBeNull()
    expect(db.eventTemplate.update).not.toHaveBeenCalled()
    expect(auditModule.audit).not.toHaveBeenCalled()
  })

  it('says in the audit log which of the template’s fields changed', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue({
      key: 'midweek',
      name: 'Réunion de semaine',
      color: '#ff00aa',
      attendanceKind: 'none',
    } as never)
    vi.mocked(db.eventTemplate.update).mockResolvedValue({ id: 1 } as never)

    await updateTemplate(db, 1, { name: 'Réunion', color: '#ff00aa', attendanceKind: 'midweek' }, 1, 9)

    expect(vi.mocked(db.eventTemplate.update).mock.calls[0][0].data).toEqual({
      name: 'Réunion',
      attendanceKind: 'midweek',
    })

    expect(auditModule.audit).toHaveBeenCalledWith({
      action: 'event_template.updated',
      congregationId: 1,
      actorId: 9,
      entityType: 'EventTemplate',
      entityId: 1,
      metadata: { fields: ['name', 'attendanceKind'] },
    })
  })

  it('saves whether a midweek type proposes its workbook, and says so in the audit log', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue({
      key: 'midweek',
      attendanceKind: 'midweek',
      proposesWorkbook: false,
    } as never)
    vi.mocked(db.eventTemplate.update).mockResolvedValue({ id: 1 } as never)

    await updateTemplate(db, 1, { proposesWorkbook: true }, 1, 9)

    expect(vi.mocked(db.eventTemplate.update).mock.calls[0][0].data).toEqual({ proposesWorkbook: true })
    expect(auditModule.audit).toHaveBeenCalledWith({
      action: 'event_template.updated',
      congregationId: 1,
      actorId: 9,
      entityType: 'EventTemplate',
      entityId: 1,
      metadata: { fields: ['proposesWorkbook'] },
    })
  })

  it('writes nothing for the workbook switch when it already holds that value', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue({
      key: 'midweek',
      attendanceKind: 'midweek',
      proposesWorkbook: true,
    } as never)

    const result = await updateTemplate(db, 1, { proposesWorkbook: true }, 1, 9)

    expect(result).toBeNull()
    expect(db.eventTemplate.update).not.toHaveBeenCalled()
  })

  it('leaves the workbook switch as it is when another field is saved', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue({
      key: 'midweek',
      name: 'Réunion',
      attendanceKind: 'midweek',
      proposesWorkbook: true,
    } as never)
    vi.mocked(db.eventTemplate.update).mockResolvedValue({ id: 1 } as never)

    await updateTemplate(db, 1, { name: 'Réunion du milieu de semaine' }, 1, 9)

    expect(vi.mocked(db.eventTemplate.update).mock.calls[0][0].data).toEqual({
      name: 'Réunion du milieu de semaine',
    })
  })
})
