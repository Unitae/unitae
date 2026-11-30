import { describe, expect, it, vi } from 'vitest'

const calls: string[] = []
const step = (name: string) => vi.fn(async () => calls.push(name))

vi.mock('./import-absences.server', () => ({ importAbsences: step('absences') }))
vi.mock('./import-attendance.server', () => ({ importAttendance: step('attendance') }))
vi.mock('./import-event-templates.server', () => ({
  importEventTemplates: step('templates'),
  importTemplateParts: step('template parts'),
  importTemplatePartAllowedRoles: step('template part roles'),
  importTemplateServiceParts: step('template services'),
  importTemplateServicePartAllowedRoles: step('template service roles'),
  importTemplateResponsibles: step('template responsibles'),
}))
vi.mock('./import-events.server', () => ({
  importEvents: vi.fn(async () => {
    calls.push('events')
    return []
  }),
  importEventParts: step('event parts'),
  importEventPartAllowedRoles: step('event part roles'),
  importEventServiceParts: step('event services'),
  settleImportedEventOrigins: step('origins'),
  importEventServicePartAllowedRoles: step('event service roles'),
}))
vi.mock('./import-part-presets.server', () => ({ importPartPresets: step('presets') }))
vi.mock('./import-kind-schedule-templates.server', () => ({
  importKindScheduleTemplates: step('kind schedule templates'),
}))
vi.mock('./import-schedules.server', () => ({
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

const { importMeetings } = await import('./import-meetings.server')

describe('importMeetings', () => {
  it('imports the meeting entities in dependency order, settles the schedules, then the template rooms and the meetings’ rooms last, reporting progress after each step', async () => {
    const progress = vi.fn(async () => {
      calls.push('·')
    })

    await importMeetings({} as never, {} as never, {} as never, 1, progress)

    expect(calls.join(' ')).toBe(
      [
        'presets ·',
        'templates kind fields ·',
        'schedule templates ·',
        'kind schedule templates ·',
        'template parts ·',
        'template part roles ·',
        'template services ·',
        'template service roles ·',
        'template responsibles ·',
        'events absences attendance field values ·',
        'schedules ·',
        'event parts ·',
        'event part roles ·',
        'event services duty holders origins ·',
        'event service roles ·',
        'settle schedules template rooms meeting rooms ·',
      ].join(' '),
    )
  })
})
