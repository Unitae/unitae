import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureItem } from '~/tests/helpers/fixture-schedules'
import { inWorkbookCongregation, WEEK, type WorkbookFixture } from './workbook.test-fixture'

// Applying a workbook proposal to a midweek programme, against the database, each case rolled back. Invented names only.

// Instant notices leave for the e-mail queue: kept here, never on a real one (as group-notices does).
const sent = vi.hoisted((): { notificationType: string; recipientId: number; payload: string }[] => [])
vi.mock('~/shared/infra/email-queue.server', () => ({
  emailQueue: { add: (_name: string, job: (typeof sent)[number]) => Promise.resolve(sent.push(job)) },
}))

/** The account ids told that a part is no longer theirs. */
const toldUnassigned = () =>
  sent.filter(job => job.notificationType === 'programme.assignment.unassigned').map(job => job.recipientId)

beforeEach(() => {
  sent.length = 0
})

const { applyWorkbookProposal } = await import('./apply-workbook-proposal.server')
const { getEventProgramme } = await import('./event-programme.queries')
const { planWorkbook } = await import('./workbook-planning.server')
const { readPresets, readSlotChoices } = await import('./workbook-programme.queries')

const TIMEZONE = 'Europe/Paris'

/** The programme of the fixture meeting: an untyped part, then the parts a workbook week fills. */
async function programmeItems(f: WorkbookFixture) {
  const paul = await f.person('Paul')
  const marc = await f.person('Marc')
  const items: FixtureItem[] = [
    { name: 'Ancien', order: 1, section: 'Joyaux' },
    { name: 'Trésors', order: 2, presetId: await f.preset('midweek-talk') },
    { name: 'Lecture', order: 3, presetId: await f.preset('bible-reading') },
    { name: 'Démo', order: 4, presetId: await f.preset('school-demonstration') },
    {
      name: 'Discours',
      order: 5,
      presetId: await f.preset('school-demonstration'),
      assigneeId: marc.memberId,
    },
    { name: 'Discours en trop', order: 6, presetId: await f.preset('school-talk'), assigneeId: paul.memberId },
    { name: 'Vie', order: 7, presetId: await f.preset('midweek-talk') },
    { name: 'Étude', order: 8, presetId: await f.preset('congregation-bible-study') },
  ]
  return { items, paul, marc }
}

/** The proposal as the meeting's programme reads now (what the page would show). */
async function planOf(f: WorkbookFixture, eventId: number, programmeId: number, status: 'draft' | 'published') {
  const event = await getEventProgramme(f.tx, eventId, f.congregationId)
  if (event == null) throw new Error('fixture meeting not found')
  return planWorkbook(f.tx, {
    event,
    schedule: { id: programmeId, status },
    congregationId: f.congregationId,
    timezone: TIMEZONE,
    locale: 'fr',
  })
}

describe('applyWorkbookProposal', () => {
  it('fills, retypes, removes, adds and places what the decisions allow, in the programme order', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'draft' })
      const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'draft')
      if (plan == null) throw new Error('no plan')

      const outcome = await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: { 'part-2': meeting.itemIds[0] }, fingerprint: plan.view.fingerprint },
      })
      expect(outcome).toEqual({
        outcome: 'applied',
        counts: { fill: 6, retype: 1, add: 1, remove: 1, placed: 1, templateTyped: 0 },
      })

      const after = await f.tx.item.findMany({
        where: { scheduleId: meeting.programmeId },
        include: { preset: true },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
      })
      expect(after.map(item => item.name)).toEqual([
        'Ancien',
        'Trésors',
        'Lecture',
        'Démo',
        'Discours',
        'Vie',
        'Vie',
        'Étude',
      ])
      // Placed: the untyped part takes the part's type, and its topic and length (not its name).
      const placed = after[0]
      expect(placed.preset?.key).toBe('midweek-talk')
      expect(placed.topic).toBe('Treasures sample')
      expect(placed.durationMin).toBe(10)
      // Retyped: the school talk, with the speaker taken off it.
      const retyped = after.find(item => item.name === 'Discours')
      expect(retyped?.preset?.key).toBe('school-talk')
      expect(retyped?.assigneeId).toBeNull()
      // Added: a copy after the part it follows, with the workbook's topic and length.
      const added = after[6]
      expect(added.topic).toBe('Living sample two')
      expect(added.durationMin).toBe(10)
      expect(added.preset?.key).toBe('midweek-talk')
      expect(added.order).toBeGreaterThan(after[5].order)
    })
  })

  it('tells the people a removed or retyped part takes from them, on a published schedule only', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items, paul, marc } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'published' })
      const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'published')
      if (plan == null) throw new Error('no plan')
      // What the page says will be told: the two people who lose a part (the retyped and the removed).
      expect([...plan.view.notified].sort()).toEqual(['Marc TEST', 'Paul TEST'])

      await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: { 'part-2': meeting.itemIds[0] }, fingerprint: plan.view.fingerprint },
      })
      expect(toldUnassigned().sort()).toEqual([marc.accountId, paul.accountId].sort())
    })
  })

  it('tells nobody on a draft', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'draft' })
      const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'draft')
      if (plan == null) throw new Error('no plan')

      await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: { 'part-2': meeting.itemIds[0] }, fingerprint: plan.view.fingerprint },
      })
      expect(toldUnassigned()).toEqual([])
    })
  })

  it('keeps a part the person keeps: it stays, and its holder is not told', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items, marc } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'published' })
      const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'published')
      if (plan == null) throw new Error('no plan')
      const removal = meeting.itemIds[5]

      const outcome = await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [removal], place: { 'part-2': meeting.itemIds[0] }, fingerprint: plan.view.fingerprint },
      })
      expect(outcome).toMatchObject({ outcome: 'applied', counts: { remove: 0 } })
      expect(await f.tx.item.findUnique({ where: { id: removal }, select: { id: true } })).not.toBeNull()
      // Only the retyped speaker loses a part: the kept one's holder is not told.
      expect(toldUnassigned()).toEqual([marc.accountId])
    })
  })

  it('refuses a proposal the programme changed since: nothing is written', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'published' })

      const outcome = await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: { 'part-2': meeting.itemIds[0] }, fingerprint: 'a proposal nobody saw' },
      })
      expect(outcome).toEqual({ outcome: 'stale' })
      expect(await f.tx.item.count({ where: { scheduleId: meeting.programmeId } })).toBe(items.length)
    })
  })

  it('refuses a part placed on an item that is not a candidate, or left unanswered', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'draft' })
      const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'draft')
      if (plan == null) throw new Error('no plan')
      const base = {
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        eventId: meeting.eventId,
      }

      expect(
        await applyWorkbookProposal(f.tx, {
          ...base,
          decisions: { keep: [], place: {}, fingerprint: plan.view.fingerprint },
        }),
      ).toEqual({ outcome: 'stale' })
      expect(
        await applyWorkbookProposal(f.tx, {
          ...base,
          decisions: { keep: [], place: { 'part-2': meeting.itemIds[1] }, fingerprint: plan.view.fingerprint },
        }),
      ).toEqual({ outcome: 'stale' })
    })
  })

  it('gives the template’s part the type a placed untyped part takes, so the next meetings are typed', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'draft' })
      const template = await f.tx.scheduleTemplate.create({
        data: { name: 'Modèle inventé', kind: 'programme', congregationId: f.congregationId },
      })
      const templatePart = await f.tx.templateItem.create({
        data: { name: 'Ancien', scheduleTemplateId: template.id, congregationId: f.congregationId },
      })
      await f.tx.item.update({ where: { id: meeting.itemIds[0] }, data: { templateItemId: templatePart.id } })
      const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'draft')
      if (plan == null) throw new Error('no plan')

      await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: { 'part-2': meeting.itemIds[0] }, fingerprint: plan.view.fingerprint },
      })

      const typed = await f.tx.templateItem.findUnique({ where: { id: templatePart.id }, select: { presetId: true } })
      expect(typed?.presetId).toBe(await f.preset('midweek-talk'))
    })
  })

  it('saves the slot of a custom type that takes a placed part, and the item keeps its type', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const custom = await f.tx.partPreset.create({
        data: { key: 'maison-imaginaire', name: 'Discours maison', scope: 'part', congregationId: f.congregationId },
      })
      const { items } = await programmeItems(f)
      items[0] = { name: 'Ancien', order: 1, presetId: custom.id }
      const meeting = await f.meeting({ items, status: 'draft' })
      const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'draft')
      if (plan == null) throw new Error('no plan')

      const outcome = await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: { 'part-2': meeting.itemIds[0] }, fingerprint: plan.view.fingerprint },
      })
      expect(outcome).toMatchObject({ outcome: 'applied' })
      const presets = await readPresets(f.tx, f.congregationId, 'fr')
      expect(await readSlotChoices(f.tx, f.congregationId, presets)).toEqual({ 'treasures-talk': custom.id })
      const placed = await f.tx.item.findUnique({ where: { id: meeting.itemIds[0] }, select: { presetId: true } })
      expect(placed?.presetId).toBe(custom.id)
    })
  })

  it('does nothing for a meeting that is not midweek', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const meeting = await f.meeting({
        items: [{ name: 'Ancien', order: 1, section: 'Joyaux' }],
        attendanceKind: 'weekend',
      })
      const outcome = await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: {}, fingerprint: 'not-read-on-a-hidden-programme' },
      })
      expect(outcome).toEqual({ outcome: 'hidden' })
    })
  })
})

describe('applyWorkbookProposal, the programme marker', () => {
  it('marks the programme as filled from the workbook once the proposal applies', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'draft' })
      const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'draft')
      if (plan == null) throw new Error('no plan')
      const before = await f.tx.schedule.findFirst({ where: { id: meeting.programmeId } })
      expect(before?.workbookFilledAt).toBeNull()

      const outcome = await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: { 'part-2': meeting.itemIds[0] }, fingerprint: plan.view.fingerprint },
      })
      expect(outcome.outcome).toBe('applied')

      const after = await f.tx.schedule.findFirst({ where: { id: meeting.programmeId } })
      expect(after?.workbookFilledAt).toBeInstanceOf(Date)
    })
  })

  it('leaves the marker unset when the decisions are stale', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'draft' })

      const outcome = await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: {}, fingerprint: 'not-the-current-proposal' },
      })
      expect(outcome).toEqual({ outcome: 'stale' })

      const after = await f.tx.schedule.findFirst({ where: { id: meeting.programmeId } })
      expect(after?.workbookFilledAt).toBeNull()
    })
  })

  it('refuses a plan a second editor changed meanwhile, and writes nothing', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const { items, paul } = await programmeItems(f)
      const meeting = await f.meeting({ items, status: 'draft' })
      const plan = await planOf(f, meeting.eventId, meeting.programmeId, 'draft')
      if (plan == null) throw new Error('no plan')
      // The second editor gives the part the proposal retypes (« Discours ») to Paul, after the plan was seen.
      await f.tx.item.update({
        where: { id_congregationId: { id: meeting.itemIds[4], congregationId: f.congregationId } },
        data: { assigneeId: paul.memberId },
      })

      const outcome = await applyWorkbookProposal(f.tx, {
        eventId: meeting.eventId,
        congregationId: f.congregationId,
        actorId: f.actorId,
        timezone: TIMEZONE,
        decisions: { keep: [], place: { 'part-2': meeting.itemIds[0] }, fingerprint: plan.view.fingerprint },
      })
      expect(outcome).toEqual({ outcome: 'stale' })

      const retyped = await f.tx.item.findUnique({ where: { id: meeting.itemIds[4] }, include: { preset: true } })
      expect(retyped?.preset?.key).toBe('school-demonstration')
      const placed = await f.tx.item.findUnique({ where: { id: meeting.itemIds[0] } })
      expect(placed?.topic).not.toBe('Treasures sample')
      const after = await f.tx.schedule.findFirst({ where: { id: meeting.programmeId } })
      expect(after?.workbookFilledAt).toBeNull()
    })
  })
})
