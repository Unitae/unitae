import { describe, expect, it } from 'vitest'
import type { WorkbookWeek } from '~/features/workbook/model/workbook.type'
import { inWorkbookCongregation, WEEK, type WorkbookFixture } from './workbook.test-fixture'

// What « Modifier le planning » shows of the workbook for its meeting: the state of the meeting's week, and the
// proposal once asked for. Against the database, each case rolled back. Invented names only.

const { getEventProgramme } = await import('~/features/events/server/event-programme.queries')
const { workbookPanelFor } = await import('./workbook-planning.server')

const TIMEZONE = 'Europe/Paris'
const everything = (): boolean => true
const nothing = (): boolean => false

/** The panel of the meeting's programme, as the editor's loader asks for it. */
async function panelOf(
  f: WorkbookFixture,
  meeting: { eventId: number; programmeId: number },
  options: { proposing?: boolean; can?: () => boolean } = {},
) {
  const event = await getEventProgramme(f.tx, meeting.eventId, f.congregationId)
  if (event == null) throw new Error('fixture meeting not found')
  return workbookPanelFor(f.tx, {
    event,
    schedule: { id: meeting.programmeId, kind: 'programme', status: 'draft' },
    congregationId: f.congregationId,
    timezone: TIMEZONE,
    locale: 'fr',
    userId: f.actorId,
    can: options.can ?? everything,
    proposing: options.proposing ?? false,
  })
}

const oneWeek = (start: string): WorkbookWeek => ({ ...WEEK, start, parts: WEEK.parts.slice(0, 2) })

describe('workbookPanelFor', () => {
  it('has no workbook to offer when none is kept', async () => {
    await inWorkbookCongregation(async f => {
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }] })
      expect(await panelOf(f, meeting)).toEqual({ status: 'none' })
    })
  })

  it('says where the kept workbooks stop when none covers the week', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-02', [oneWeek('2099-02-02'), oneWeek('2099-02-09')])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }] })
      expect(await panelOf(f, meeting)).toEqual({ status: 'not-covered', lastWeek: '2099-02-09' })
    })
  })

  it('says the week has no programme when a kept issue spans it without holding it (the Memorial week)', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-02', [oneWeek('2099-02-23'), oneWeek('2099-03-09')])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }] })
      expect(await panelOf(f, meeting)).toEqual({ status: 'no-week' })
    })
  })

  it('says the week could not be read when its issue lists it as unread, and keeps the drop zone for a better read', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [], ['2099-03-02'])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }] })
      expect(await panelOf(f, meeting)).toEqual({ status: 'unread' })
    })
  })

  it('prefers a readable copy of the week to another issue’s unread mark', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-02', [], ['2099-03-02'])
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }] })
      expect(await panelOf(f, meeting)).toMatchObject({ status: 'available', week: { issue: '2099-03' } })
    })
  })

  it('offers the workbook of the week when a kept issue holds it', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }] })
      expect(await panelOf(f, meeting)).toEqual({
        status: 'available',
        week: { start: '2099-03-02', reading: WEEK.reading, issue: '2099-03' },
      })
    })
  })

  it('proposes the changes once asked for, and only then', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const trésors = await f.preset('midweek-talk')
      const meeting = await f.meeting({
        items: [
          { name: 'Ancien', order: 1, section: 'Joyaux' },
          { name: 'Trésors', order: 2, presetId: trésors },
        ],
      })
      const panel = await panelOf(f, meeting, { proposing: true })
      expect(panel.status).toBe('proposed')
      if (panel.status !== 'proposed') return
      expect(panel.proposal.week).toEqual({ start: '2099-03-02', reading: WEEK.reading, issue: '2099-03' })
      expect(panel.proposal.published).toBe(false)
      // The untyped part is the candidate for the part the workbook has no place for: the treasures' second talk.
      expect(panel.proposal.unplaced.map(entry => entry.key)).toContain('part-2')
      expect(panel.proposal.unplaced.find(entry => entry.key === 'part-2')?.candidates).toEqual([
        { itemId: expect.any(Number), name: 'Ancien' },
      ])
      expect(panel.proposal.fingerprint).toEqual(expect.any(String))

      expect(await panelOf(f, meeting)).toMatchObject({ status: 'available' })
    })
  })

  it('is hidden for a meeting that is not midweek', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({
        items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }],
        attendanceKind: 'weekend',
      })
      expect(await panelOf(f, meeting)).toEqual({ status: 'hidden' })
    })
  })

  it('is hidden for a reader who may not fill the programme', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({ items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }] })
      expect(await panelOf(f, meeting, { can: nothing })).toEqual({ status: 'hidden' })
    })
  })

  it('reads the meeting’s week in the congregation’s zone: late on a Monday UTC is already Tuesday in Paris', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({
        items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }],
        startDate: new Date('2099-03-02T23:30:00Z'),
      })
      expect(await panelOf(f, meeting)).toMatchObject({ status: 'available', week: { start: '2099-03-02' } })
    })
  })

  it('reads a Sunday late UTC as the Monday it already is in Paris, so as the next week', async () => {
    // Sunday 2099-03-01 23:30 UTC is Monday 2099-03-02 00:30 in Paris: the week of the kept workbook. Read in UTC it
    // would fall on the week of 2099-02-23, which the kept issue does not hold.
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({
        items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }],
        startDate: new Date('2099-03-01T23:30:00Z'),
      })
      expect(await panelOf(f, meeting)).toMatchObject({ status: 'available', week: { start: '2099-03-02' } })
    })
  })
})
