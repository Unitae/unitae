import { describe, expect, it } from 'vitest'
import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import { Permission } from '~/shared/types/permission'
import { setScheduleResponsible } from '~/tests/helpers/schedule-responsible'
import { inWorkbookCongregation, WEEK, type WorkbookFixture } from './workbook.test-fixture'

// The programmes list's workbook link, read through the one path the list and the calendar share. Invented names only,
// each case rolled back in a congregation of its own.

const { eventsListRows } = await import('~/features/events/server/events-list-rows.server')

const TIMEZONE = 'Europe/Paris'
const FROM = new Date('2099-02-28T00:00:00Z')
const TO = new Date('2099-03-31T23:59:59Z')
const NOW = new Date('2099-02-01T12:00:00Z')
/** Nobody with a role here: the reader may fill nothing but what `can` grants. */
const NOBODY = -1

/**
 * An account that answers for the midweek program schedule through a role of its own, and holds no Manage or
 * Assign: the program's responsible, as Settings names one.
 */
async function programmeResponsibleAccount(f: WorkbookFixture, programmeId: number): Promise<number> {
  const kind = await f.tx.eventTemplate.findFirstOrThrow({
    where: { key: 'midweek-meeting', congregationId: f.congregationId },
    select: { id: true },
  })
  const role = await f.tx.role.create({
    data: { key: `wb-programme-${f.congregationId}`, name: 'Programme', congregationId: f.congregationId },
  })
  await setScheduleResponsible(f.tx, kind.id, role.id, f.congregationId)
  // The fixture's programme names no template: the meeting's programme takes the kind's programme template, as made.
  const template = await f.tx.eventKindScheduleTemplate.findFirstOrThrow({
    where: { eventKindId: kind.id, congregationId: f.congregationId, scheduleTemplate: { kind: 'programme' } },
    orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
    select: { scheduleTemplateId: true },
  })
  await f.tx.schedule.update({
    where: { id_congregationId: { id: programmeId, congregationId: f.congregationId } },
    data: { scheduleTemplateId: template.scheduleTemplateId },
  })
  const account = await f.tx.userAccount.create({
    data: { email: `wb-programme-${f.congregationId}@test.com`, password: 'x', congregationId: f.congregationId },
  })
  await f.tx.userRoleAssignment.create({
    data: { userId: account.id, roleId: role.id, congregationId: f.congregationId },
  })
  return account.id
}

function linkOf(rows: ProgrammeRowData[], eventId: number) {
  const row = rows.find(each => each.id === eventId)
  if (row == null) throw new Error(`event ${eventId} not listed`)
  return row.workbook
}

describe('eventsListRows, the workbook link of a midweek programme', () => {
  it('offers the fill link on a midweek programme of a covered week', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1 }], attendanceKind: 'midweek' })
      const { rows } = await eventsListRows(f.tx, {
        can: () => true,
        userId: NOBODY,
        congregationId: f.congregationId,
        viewer: { prepares: true },
        from: FROM,
        to: TO,
        now: NOW,
        timezone: TIMEZONE,
      })
      expect(linkOf(rows, meeting.eventId)).toEqual({ scheduleId: meeting.programmeId, state: 'fill' })
    })
  })

  it('offers nothing when no kept workbook covers the meeting week', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-04', [{ ...WEEK, start: '2099-04-06' }])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1 }], attendanceKind: 'midweek' })
      const { rows } = await eventsListRows(f.tx, {
        can: () => true,
        userId: NOBODY,
        congregationId: f.congregationId,
        viewer: { prepares: true },
        from: FROM,
        to: TO,
        now: NOW,
        timezone: TIMEZONE,
      })
      expect(linkOf(rows, meeting.eventId)).toBeNull()
    })
  })

  it('offers nothing once the programme is marked as filled from the workbook', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1 }], attendanceKind: 'midweek' })
      await f.tx.schedule.update({
        where: { id_congregationId: { id: meeting.programmeId, congregationId: f.congregationId } },
        data: { workbookFilledAt: new Date('2099-02-15T09:00:00Z') },
      })
      const { rows } = await eventsListRows(f.tx, {
        can: () => true,
        userId: NOBODY,
        congregationId: f.congregationId,
        viewer: { prepares: true },
        from: FROM,
        to: TO,
        now: NOW,
        timezone: TIMEZONE,
      })
      expect(linkOf(rows, meeting.eventId)).toBeNull()
    })
  })

  it('offers nothing to a reader who may not fill the programme', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1 }], attendanceKind: 'midweek' })
      const { rows } = await eventsListRows(f.tx, {
        can: permission => permission === Permission.CanViewPrograms,
        userId: NOBODY,
        congregationId: f.congregationId,
        viewer: { prepares: true },
        from: FROM,
        to: TO,
        now: NOW,
        timezone: TIMEZONE,
      })
      expect(linkOf(rows, meeting.eventId)).toBeNull()
    })
  })

  it('asks to validate the workbook on a midweek type that proposes it, and fills nothing', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1 }], attendanceKind: 'midweek' })
      const event = await f.tx.event.findFirstOrThrow({ where: { id: meeting.eventId }, select: { templateId: true } })
      await f.tx.eventTemplate.updateMany({
        where: { id: event.templateId ?? -1, congregationId: f.congregationId },
        data: { proposesWorkbook: true },
      })
      const { rows } = await eventsListRows(f.tx, {
        can: () => true,
        userId: NOBODY,
        congregationId: f.congregationId,
        viewer: { prepares: true },
        from: FROM,
        to: TO,
        now: NOW,
        timezone: TIMEZONE,
      })
      expect(linkOf(rows, meeting.eventId)).toEqual({ scheduleId: meeting.programmeId, state: 'validate' })
    })
  })

  it('offers nothing to a reader who may only assign: « Modifier le planning » would refuse them', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1 }], attendanceKind: 'midweek' })
      const { rows } = await eventsListRows(f.tx, {
        can: permission => permission === Permission.CanViewPrograms || permission === Permission.CanAssignProgramParts,
        userId: NOBODY,
        congregationId: f.congregationId,
        viewer: { prepares: true },
        from: FROM,
        to: TO,
        now: NOW,
        timezone: TIMEZONE,
      })
      expect(linkOf(rows, meeting.eventId)).toBeNull()
    })
  })

  it('offers the fill link to the responsible of the program schedule, who holds no Manage', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1 }], attendanceKind: 'midweek' })
      const responsible = await programmeResponsibleAccount(f, meeting.programmeId)
      const { rows } = await eventsListRows(f.tx, {
        can: permission => permission === Permission.CanViewPrograms,
        userId: responsible,
        congregationId: f.congregationId,
        viewer: { prepares: true },
        from: FROM,
        to: TO,
        now: NOW,
        timezone: TIMEZONE,
      })
      expect(linkOf(rows, meeting.eventId)).toEqual({ scheduleId: meeting.programmeId, state: 'fill' })
    })
  })

  it('reads a Sunday late UTC in the congregation’s zone, as the Monday it is in Paris', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({
        items: [{ name: 'Ancien', order: 1 }],
        attendanceKind: 'midweek',
        startDate: new Date('2099-03-01T23:30:00Z'),
      })
      const { rows } = await eventsListRows(f.tx, {
        can: () => true,
        userId: NOBODY,
        congregationId: f.congregationId,
        viewer: { prepares: true },
        from: FROM,
        to: TO,
        now: NOW,
        timezone: TIMEZONE,
      })
      expect(linkOf(rows, meeting.eventId)).toEqual({ scheduleId: meeting.programmeId, state: 'fill' })
    })
  })

  it('judges each row by its own week, from one read of the kept weeks', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const covered = await f.meeting({ items: [{ name: 'Ancien', order: 1 }], attendanceKind: 'midweek' })
      const outside = await f.meeting({
        items: [{ name: 'Ancien', order: 1 }],
        attendanceKind: 'midweek',
        startDate: new Date('2099-03-17T17:00:00Z'),
      })
      const { rows } = await eventsListRows(f.tx, {
        can: () => true,
        userId: NOBODY,
        congregationId: f.congregationId,
        viewer: { prepares: true },
        from: FROM,
        to: TO,
        now: NOW,
        timezone: TIMEZONE,
      })
      expect(linkOf(rows, covered.eventId)).not.toBeNull()
      expect(linkOf(rows, outside.eventId)).toBeNull()
    })
  })
})
