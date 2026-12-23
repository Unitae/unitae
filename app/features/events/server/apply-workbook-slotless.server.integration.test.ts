import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkbookWeek } from '~/features/workbook/model/workbook.type'
import {
  inWorkbookCongregation,
  WEEK_START,
  type WorkbookFixture,
} from '~/features/workbook/server/workbook.test-fixture'
import type { FixtureItem } from '~/tests/helpers/fixture-schedules'

// A workbook part with no slot of its own (a ministry discussion, here) placed on a part of the programme, when the
// programme has no typed ministry part to receive it. Against the database, each case rolled back. Invented names.

const sent = vi.hoisted((): { notificationType: string }[] => [])
vi.mock('~/shared/infra/email-queue.server', () => ({
  emailQueue: { add: (_name: string, job: (typeof sent)[number]) => Promise.resolve(sent.push(job)) },
}))

beforeEach(() => {
  sent.length = 0
})

const { applyWorkbookProposal } = await import('./apply-workbook-proposal.server')
const { getEventProgramme } = await import('./event-programme.queries')
const { planWorkbook } = await import('~/features/workbook/server/workbook-planning.server')

const TIMEZONE = 'Europe/Paris'

const DISCUSSION_WEEK: WorkbookWeek = {
  start: WEEK_START,
  reading: 'LIVRE IMAGINAIRE 3',
  parts: [
    { number: 1, section: 'treasures', title: 'Treasures sample', minutes: 10, kind: 'talk' },
    { number: 2, section: 'treasures', title: 'Reading sample', minutes: 4, kind: 'bible-reading' },
    { number: 3, section: 'ministry', title: 'Discussion sample', minutes: 15, kind: 'discussion' },
    { number: 4, section: 'living', title: 'Living sample', minutes: 15, kind: 'talk' },
    { number: 5, section: 'living', title: 'Study sample', minutes: 30, kind: 'congregation-bible-study' },
  ],
}

/** Treasures, reading, one ministry part (`ministry`), the living talk and the study. */
async function programme(f: WorkbookFixture, ministry: FixtureItem) {
  const items: FixtureItem[] = [
    { name: 'Trésors', order: 1, presetId: await f.preset('midweek-talk') },
    { name: 'Lecture', order: 2, presetId: await f.preset('bible-reading') },
    ministry,
    { name: 'Vie', order: 4, presetId: await f.preset('midweek-talk') },
    { name: 'Étude', order: 5, presetId: await f.preset('congregation-bible-study') },
  ]
  return items
}

async function planOf(f: WorkbookFixture, eventId: number, programmeId: number, status: 'draft' | 'published') {
  const event = await getEventProgramme(f.tx, eventId, f.congregationId)
  if (event == null) throw new Error('fixture meeting not found')
  const plan = await planWorkbook(f.tx, {
    event,
    schedule: { id: programmeId, status },
    congregationId: f.congregationId,
    timezone: TIMEZONE,
    locale: 'fr',
  })
  if (plan == null) throw new Error('no plan')
  return plan
}

async function placeDiscussion(f: WorkbookFixture, meeting: { eventId: number; programmeId: number }, target: number) {
  const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'published')
  return applyWorkbookProposal(f.tx, {
    eventId: meeting.eventId,
    congregationId: f.congregationId,
    actorId: f.actorId,
    timezone: TIMEZONE,
    decisions: { keep: [], place: { 'part-3': target }, fingerprint: plan.view.fingerprint },
  })
}

describe('applyWorkbookProposal, a part with no slot placed by hand', () => {
  it('fills a custom-typed part without changing its type or its people, and tells nobody', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [DISCUSSION_WEEK])
      const custom = await f.tx.partPreset.create({
        data: { key: 'maison-imaginaire', name: 'Exposé maison', scope: 'part', congregationId: f.congregationId },
      })
      const marc = await f.person('Marc')
      const items = await programme(f, { name: 'Ministère', order: 3, presetId: custom.id, assigneeId: marc.memberId })
      const meeting = await f.meeting({ items, status: 'published' })
      const ministry = meeting.itemIds[2] as number

      expect(await placeDiscussion(f, meeting, ministry)).toMatchObject({ outcome: 'applied' })

      const placed = await f.tx.item.findUnique({
        where: { id: ministry },
        select: { presetId: true, assigneeId: true, topic: true, durationMin: true },
      })
      expect(placed).toEqual({
        presetId: custom.id,
        assigneeId: marc.memberId,
        topic: 'Discussion sample',
        durationMin: 15,
      })
      expect(sent).toEqual([])
    })
  })

  it('fills an untyped part and leaves it and its template part untyped', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [DISCUSSION_WEEK])
      const items = await programme(f, { name: 'Ministère', order: 3, section: 'Ministère' })
      const meeting = await f.meeting({ items, status: 'published' })
      const ministry = meeting.itemIds[2] as number
      const template = await f.tx.scheduleTemplate.create({
        data: { name: 'Modèle inventé', kind: 'programme', congregationId: f.congregationId },
      })
      const templatePart = await f.tx.templateItem.create({
        data: { name: 'Ministère', scheduleTemplateId: template.id, congregationId: f.congregationId },
      })
      await f.tx.item.update({ where: { id: ministry }, data: { templateItemId: templatePart.id } })

      expect(await placeDiscussion(f, meeting, ministry)).toMatchObject({ outcome: 'applied' })

      const placed = await f.tx.item.findUnique({ where: { id: ministry }, select: { presetId: true, topic: true } })
      expect(placed).toEqual({ presetId: null, topic: 'Discussion sample' })
      const kept = await f.tx.templateItem.findUnique({ where: { id: templatePart.id }, select: { presetId: true } })
      expect(kept?.presetId).toBeNull()
    })
  })

  it('leaves the next proposal for the meeting asking the same question, and moving or removing nothing', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [DISCUSSION_WEEK])
      const items = await programme(f, { name: 'Ministère', order: 3, section: 'Ministère' })
      const meeting = await f.meeting({ items, status: 'published' })
      const ministry = meeting.itemIds[2] as number
      await placeDiscussion(f, meeting, ministry)

      const again = await planOf(f, meeting.eventId, meeting.programmeId, 'published')
      expect(again.proposal.changes).toEqual([])
      expect(again.proposal.unplaced.map(entry => entry.part.number)).toEqual([3])
    })
  })
})
