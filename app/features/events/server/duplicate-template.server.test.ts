import { beforeEach, describe, expect, it, vi } from 'vitest'

// « Dupliquer » on a meeting type: another type using the same schedule templates (user, 2026-11-27); the items stay in
// them, the integration test reads what its meetings get.

// Everyone, for a kind and its repetitions: who they are for has its own tests (audience-copies.integration.test.ts).
vi.mock('~/features/events/server/event-audience.server', () => ({
  copyAudience: () => Promise.resolve(),
}))
vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    eventTemplate: { findFirst: vi.fn(), create: vi.fn() },
    eventKindScheduleTemplate: { createMany: vi.fn() },
    eventKindField: { create: vi.fn() },
    // Its repetitions: the integration test reads what the copy gets.
    recurrenceRule: { findMany: vi.fn() },
  },
}))

vi.mock('~/shared/domain/audit.server', () => ({
  AuditAction: { TemplateDuplicated: 'event_template.duplicated' },
  audit: vi.fn(),
}))

const { duplicateTemplate } = await import('./duplicate-template.server')
const { audit } = await import('~/shared/domain/audit.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

const source = (overrides: Record<string, unknown> = {}) => ({
  id: 4,
  name: 'Réunion de semaine',
  key: 'midweek-meeting',
  description: 'Vie et ministère',
  weekDay: 4,
  isRecurring: true,
  attendanceKind: 'midweek',
  startTime: '19:00',
  endTime: '20:45',
  scheduleTemplates: [
    { scheduleTemplateId: 8, order: 0, inForm: false },
    // Its duties filled in the event form (D59): the copy's too.
    { scheduleTemplateId: 3, order: 1, inForm: true },
  ],
  // Its questions: the integration test reads what the copy asks.
  fields: [],
  ...overrides,
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.eventTemplate.create).mockResolvedValue({ id: 40, name: 'Réunion de semaine (copie)' } as never)
  vi.mocked(db.recurrenceRule.findMany).mockResolvedValue([])
})

describe('duplicateTemplate', () => {
  it('answers null for a type it cannot read, and for a built-in one, writing nothing', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValueOnce(null as never)
    expect(await duplicateTemplate(db, 99, 1, 9, { today: '2026-12-03', withRepetitions: false })).toBeNull()
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValueOnce(source({ key: 'freeform' }) as never)
    expect(await duplicateTemplate(db, 4, 1, 9, { today: '2026-12-03', withRepetitions: false })).toBeNull()
    expect(vi.mocked(db.eventTemplate.create).mock.calls).toEqual([])
  })

  it('copies the type’s own fields and links its schedule templates, in their order', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(source() as never)

    const copy = await duplicateTemplate(db, 4, 1, 9, { today: '2026-12-03', withRepetitions: false })

    expect(copy?.id).toBe(40)
    expect(vi.mocked(db.eventTemplate.create).mock.calls[0][0].data).toMatchObject({
      description: 'Vie et ministère',
      attendanceKind: 'midweek',
      congregationId: 1,
    })
    // Not the day an older one left on it: the job would make a repetition of it, which Réglages no longer shows (D77).
    const written = vi.mocked(db.eventTemplate.create).mock.calls[0][0].data
    // The kind's own weekday, hours and flag are written by nothing (8a-3b).
    for (const column of ['isRecurring', 'weekDay', 'startTime', 'endTime', 'generatedUntil']) {
      expect(written).not.toHaveProperty(column)
    }
    expect(vi.mocked(db.eventKindScheduleTemplate.createMany).mock.calls[0][0]).toEqual({
      data: [
        { eventKindId: 40, scheduleTemplateId: 8, order: 0, inForm: false, congregationId: 1 },
        { eventKindId: 40, scheduleTemplateId: 3, order: 1, inForm: true, congregationId: 1 },
      ],
    })
  })

  // Its length too (D14): a copy of a cleaning week is a cleaning week.
  it('copies a type made of whole days with its number of days', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      source({ attendanceKind: 'none', wholeDays: true, durationDays: 7 }) as never,
    )
    await duplicateTemplate(db, 4, 1, 9, { today: '2026-12-03', withRepetitions: false })
    expect(vi.mocked(db.eventTemplate.create).mock.calls[0][0].data).toMatchObject({ wholeDays: true, durationDays: 7 })
  })

  it('links nothing for a type using no template', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(source({ scheduleTemplates: [] }) as never)
    await duplicateTemplate(db, 4, 1, 9, { today: '2026-12-03', withRepetitions: false })
    expect(vi.mocked(db.eventKindScheduleTemplate.createMany).mock.calls).toEqual([])
  })

  it('says in the audit log which type the copy comes from', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(source() as never)
    await duplicateTemplate(db, 4, 1, 9, { today: '2026-12-03', withRepetitions: false })
    expect(vi.mocked(audit).mock.calls[0][0]).toMatchObject({
      action: 'event_template.duplicated',
      entityId: 40,
      metadata: { from: 4 },
    })
  })
})
