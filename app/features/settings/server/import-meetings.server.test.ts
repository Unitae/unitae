import { describe, expect, it, vi } from 'vitest'

const calls: string[] = []
const step = (name: string) => vi.fn(async () => calls.push(name))

vi.mock('./import-absences.server', () => ({ importAbsences: step('absences') }))
vi.mock('./import-attendance.server', () => ({ importAttendance: step('attendance') }))
vi.mock('./import-workbooks.server', () => ({ importWorkbooks: step('workbooks') }))
vi.mock('./import-event-templates.server', () => ({ importEventTemplates: step('templates') }))
vi.mock('./import-template-items.server', () => ({
  importTemplateParts: step('template parts'),
  importTemplatePartAllowedRoles: step('template part roles'),
  importTemplateServiceParts: step('template services'),
  importTemplateServicePartAllowedRoles: step('template service roles'),
}))
// What the archive said of its kinds' responsibles reaches the settle step in memory: nothing else carries it.
const archivedResponsibles = new Map([[10, { programme: 70, service: null }]])
vi.mock('./import-template-responsibles.server', () => ({
  importTemplateResponsibles: vi.fn(() => {
    calls.push('template responsibles')
    return archivedResponsibles
  }),
}))
vi.mock('./import-events.server', () => ({
  importEvents: vi.fn(() => {
    calls.push('events')
    return []
  }),
  settleImportedEventOrigins: step('origins'),
  restoreContentMarks: step('marks'),
}))
vi.mock('./import-event-items.server', () => ({
  importEventParts: vi.fn(() => {
    calls.push('event parts')
  }),
  importEventPartAllowedRoles: step('event part roles'),
  importEventServiceParts: vi.fn(() => {
    calls.push('event services')
  }),
  importEventServicePartAllowedRoles: step('event service roles'),
}))
vi.mock('./import-part-presets.server', () => ({ importPartPresets: step('presets') }))
vi.mock('./import-kind-schedule-templates.server', () => ({
  importKindScheduleTemplates: step('kind schedule templates'),
}))
// The duties schedule templates the congregation had, noted before any kind is restored, reach the settle step.
const dutyTemplatesBefore = new Set([30])
vi.mock('./import-schedules.server', () => ({
  dutyTemplatesBeforeRestore: vi.fn(() => {
    calls.push('duty templates before')
    return dutyTemplatesBefore
  }),
  importScheduleTemplates: step('schedule templates'),
  importEventSchedules: step('schedules'),
  settleImportedSchedules: step('settle schedules'),
}))
vi.mock('./import-template-rooms.server', () => ({ importTemplateRooms: step('template rooms') }))
vi.mock('./import-meeting-rooms.server', () => ({ importMeetingRooms: step('meeting rooms') }))
vi.mock('./import-kind-fields.server', () => ({
  importKindFields: step('kind fields'),
  importEventFieldValues: step('field values'),
}))
vi.mock('./import-duty-holders.server', () => ({ importDutyHolders: step('duty holders') }))
vi.mock('./import-recurrence-rules.server', () => ({ importRecurrenceRules: step('archived repetitions') }))
// Once the kinds, the repetitions and the events are in.
vi.mock('./import-audiences.server', () => ({ importAudiences: step('audiences') }))
// Each recurring kind's repetition, in the congregation's own zone.
const zones: string[] = []
vi.mock('~/features/events/index.server', () => ({
  syncRecurringKinds: vi.fn((_db: unknown, ctx: { timeZone: string }) => {
    calls.push('repetitions')
    zones.push(ctx.timeZone)
    return Promise.resolve()
  }),
}))
const db = { congregation: { findFirstOrThrow: vi.fn(() => Promise.resolve({ timezone: 'America/Montreal' })) } }

const { importMeetings } = await import('./import-meetings.server')

describe('importMeetings', () => {
  it('imports the meeting entities in dependency order, settles the schedules, then the template rooms, the meetings’ rooms and the repetitions last, reporting progress after each step', async () => {
    const progress = vi.fn(() => {
      calls.push('·')
      return Promise.resolve()
    })

    // An archive carrying its repetitions: the restore gives none from the kinds' weekdays.
    await importMeetings({ file: () => ({}) } as never, db as never, {} as never, 1, progress)

    expect(calls.join(' ')).toBe(
      [
        'presets ·',
        'duty templates before templates kind fields ·',
        'schedule templates ·',
        'kind schedule templates ·',
        'template parts ·',
        'template part roles ·',
        'template services ·',
        'template service roles ·',
        'template responsibles ·',
        'events archived repetitions audiences absences attendance workbooks field values ·',
        'schedules ·',
        'event parts ·',
        'event part roles ·',
        'event services duty holders origins ·',
        'event service roles ·',
        'settle schedules template rooms meeting rooms repetitions marks ·',
      ].join(' '),
    )
    expect(zones).toEqual(['America/Montreal'])
    const { settleImportedSchedules } = await import('./import-schedules.server')
    expect(vi.mocked(settleImportedSchedules).mock.calls[0]?.[3]).toBe(archivedResponsibles)
    expect(vi.mocked(settleImportedSchedules).mock.calls[0]?.[4]).toBe(dutyTemplatesBefore)
  })
})
