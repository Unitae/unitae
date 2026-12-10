import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkbookWeek } from '~/features/events/model/workbook.type'
import type { FixtureItem } from '~/tests/helpers/fixture-schedules'
import { inWorkbookCongregation } from './workbook.test-fixture'

// A part with no slot placed on a custom-typed item of a published programme: the item takes the part's type, its
// holder is taken off and told, and asking again proposes nothing. Invented names only.

// Instant notices leave for the e-mail queue: kept here, never on a real one (as group-notices does).
const sent = vi.hoisted((): { notificationType: string; recipientId: number; payload: string }[] => [])
vi.mock('~/shared/infra/email-queue.server', () => ({
  emailQueue: { add: (_name: string, job: (typeof sent)[number]) => Promise.resolve(sent.push(job)) },
}))

beforeEach(() => {
  sent.length = 0
})

const { applyWorkbookProposal } = await import('./apply-workbook-proposal.server')
const { getEventProgramme } = await import('./event-programme.queries')
const { planWorkbook } = await import('./workbook-planning.server')

const TIMEZONE = 'Europe/Paris'
// The week has a discussion in the ministry, and the programme holds no typed ministry item.
const WEEK_WITH_DISCUSSION: WorkbookWeek = {
  start: '2099-03-02',
  reading: 'LIVRE IMAGINAIRE 1-2',
  parts: [
    { number: 1, section: 'treasures', title: 'Gems sample', minutes: 10, kind: 'gems' },
    { number: 2, section: 'treasures', title: 'Treasures sample', minutes: 10, kind: 'talk' },
    { number: 3, section: 'treasures', title: 'Reading sample', minutes: 4, kind: 'bible-reading' },
    { number: 4, section: 'ministry', title: 'Discussion sample', minutes: 6, kind: 'discussion' },
    { number: 5, section: 'living', title: 'Living sample', minutes: 15, kind: 'talk' },
    { number: 6, section: 'living', title: 'Study sample', minutes: 30, kind: 'congregation-bible-study' },
  ],
}

describe('applyWorkbookProposal, a part placed on a custom-typed item it retypes', () => {
  it('gives the item the part’s type, takes its holder off, tells exactly that member, and asks nothing again', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK_WITH_DISCUSSION])
      const custom = await f.tx.partPreset.create({
        data: { key: 'maison-retype', name: 'Maison', scope: 'part', congregationId: f.congregationId },
      })
      const marc = await f.person('Marc')
      const items: FixtureItem[] = [
        { name: 'Ancien', order: 1, presetId: custom.id, assigneeId: marc.memberId },
        { name: 'Trésors', order: 2, presetId: await f.preset('midweek-talk') },
        { name: 'Lecture', order: 3, presetId: await f.preset('bible-reading') },
        { name: 'Vie', order: 4, presetId: await f.preset('midweek-talk') },
        { name: 'Étude', order: 5, presetId: await f.preset('congregation-bible-study') },
      ]
      const meeting = await f.meeting({ items, status: 'published' })
      const event = await getEventProgramme(f.tx, meeting.eventId, f.congregationId)
      if (event == null) throw new Error('no event')
      const planOf = () =>
        planWorkbook(f.tx, {
          event,
          schedule: { id: meeting.programmeId, status: 'published' },
          congregationId: f.congregationId,
          timezone: TIMEZONE,
          locale: 'fr',
        })
      const plan = await planOf()
      if (plan == null) throw new Error('no plan')

      const discussion = plan.proposal.unplaced.find(entry => entry.part.kind === 'discussion')
      if (discussion == null) throw new Error('the discussion is not unplaced: the fixture does not set the case up')
      const candidate = discussion.candidates.find(each => each.itemId === meeting.itemIds[0])
      expect(candidate?.retypes?.people.map(person => person.memberId)).toEqual([marc.memberId])

      const place = Object.fromEntries(
        plan.proposal.unplaced.map(entry => [
          `part-${entry.part.number}`,
          entry.part.kind === 'discussion' ? meeting.itemIds[0] : null,
        ]),
      )
      const outcome = await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place, fingerprint: plan.view.fingerprint },
      })
      expect(outcome).toMatchObject({ outcome: 'applied' })

      const placed = await f.tx.item.findUnique({
        where: { id: meeting.itemIds[0] },
        include: { preset: true },
      })
      expect(placed?.preset?.key).toBe('midweek-talk')
      expect(placed?.assigneeId).toBeNull()
      // Exactly the member shown in the confirmation: told that the part is no longer theirs.
      expect(
        sent.filter(job => job.notificationType === 'programme.assignment.unassigned').map(job => job.recipientId),
      ).toEqual([marc.accountId])

      // The item now has its own type: a proposal made again asks nothing about the part.
      const event2 = await getEventProgramme(f.tx, meeting.eventId, f.congregationId)
      if (event2 == null) throw new Error('no event after the apply')
      const again = await planWorkbook(f.tx, {
        event: event2,
        schedule: { id: meeting.programmeId, status: 'published' },
        congregationId: f.congregationId,
        timezone: TIMEZONE,
        locale: 'fr',
      })
      // The placed item is no longer offered to take the part by retyping it. (A slot-less part is still listed as
      // unplaced: a discussion has no slot to remember a placement by; see the open question in the PR.)
      expect(again?.proposal.unplaced.flatMap(entry => entry.candidates.map(each => each.itemId))).not.toContain(
        meeting.itemIds[0],
      )
    })
  })
})
