import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { addDays, dayOf } from '~/shared/utils/calendar-day'
import { combineLocalDateTime } from '~/shared/utils/event-time'
import { waitingAssigned } from '~/tests/fixtures/stoppable-repetition'

const audited = vi.hoisted(() => [] as { action: string; entityId: number; metadata?: unknown }[])
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: (entry: { action: string; entityId: number; metadata?: unknown }) => audited.push(entry),
}))

// « À partir du »: the repetition ends and another takes over, or is changed in place
// before it starts, and each coming event does what the list beside the form said. Under the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { changeRepetition } = await import('./change-repetition.server')
const { extendRecurringEvents } = await import('./recurring-events.server')

const PARIS = 'Europe/Paris'
// Monday 30 November 2026, 10:00 in Paris: the job plans up to Saturday 30 January 2027.
const NOW = new Date('2026-11-30T09:00:00Z')

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  audited.length = 0
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `rep-change-${process.pid}-${Date.now()}-${seq++}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: PARIS } })
        ).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        result = await fn(tx, congregationId)
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

interface RuleData {
  weekDay?: number
  startTime?: string
  endTime?: string
  validFrom?: string
  validUntil?: string | null
  generatedUntil?: string | null
  name?: string | null
  format?: 'OnSite' | 'Hybrid' | 'Remote' | null
}

/** A field service kind asking « Lieu », filling « Conducteur » in the form, with one repetition on Wednesdays 9:30. */
async function fixture(tx: Tx, congregationId: number, rule: RuleData = {}) {
  const person = async (lastname: string) => {
    const member = await tx.member.create({ data: { firstname: 'A', lastname, congregationId } })
    const account = await tx.userAccount.create({
      data: { email: `${lastname}-${seq++}@test.invalid`, password: 'x', memberId: member.id, congregationId },
    })
    return { member: member.id, account: account.id }
  }
  const actorId = (
    await tx.userAccount.create({ data: { email: `actor-${seq++}@test.invalid`, password: 'x', congregationId } })
  ).id
  const kind = await tx.eventTemplate.create({
    data: { name: 'Prédication', key: `p-${seq++}`, congregationId },
  })
  const place = await tx.eventKindField.create({
    data: { eventKindId: kind.id, name: 'Lieu', type: 'text', order: 1, congregationId },
  })
  const template = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Conducteurs', congregationId } })
  await tx.eventKindScheduleTemplate.create({
    data: { eventKindId: kind.id, scheduleTemplateId: template.id, order: 0, inForm: true, congregationId },
  })
  const conductor = await tx.templateItem.create({
    data: { name: 'Conducteur', scheduleTemplateId: template.id, congregationId },
  })
  const alain = await person('DUBOIS')
  const julien = await person('GIRARD')
  const stored = await tx.recurrenceRule.create({
    data: {
      eventKindId: kind.id,
      weekDay: 3,
      startTime: '09:30',
      endTime: '11:00',
      validFrom: '2026-11-04',
      generatedUntil: '2027-01-30',
      ...rule,
      fieldValues: { [place.id]: { value: 'Salle', memberId: null } },
      assignees: { [conductor.id]: alain.member },
      congregationId,
    },
  })
  const f = {
    congregationId,
    actorId,
    kind: kind.id,
    place: place.id,
    template: template.id,
    conductor: conductor.id,
    alain,
    julien,
    rule: stored.id,
  }
  /** An event as the job made it: its answer, its conductor in a published duties schedule, untouched. */
  const event = async (day: string, of: { name?: string; status?: string; terms?: RuleData } = {}) => {
    const terms = { startTime: '09:30', endTime: '11:00', ...of.terms }
    const made = await tx.event.create({
      data: {
        name: of.name ?? stored.name ?? 'Prédication',
        templateId: kind.id,
        origin: 'job',
        recurrenceRuleId: stored.id,
        occurrenceDay: day,
        startDate: combineLocalDateTime(day, terms.startTime, PARIS),
        endDate: combineLocalDateTime(day, terms.endTime, PARIS),
        congregationId,
      },
    })
    await tx.eventFieldValue.create({
      data: { eventId: made.id, fieldId: place.id, value: 'Salle', memberId: null, congregationId },
    })
    const schedule = await tx.schedule.create({
      data: {
        eventId: made.id,
        kind: 'duty',
        name: 'Conducteurs',
        status: of.status ?? 'published',
        scheduleTemplateId: template.id,
        congregationId,
      },
    })
    const item = await tx.item.create({
      data: {
        name: 'Conducteur',
        eventId: made.id,
        scheduleId: schedule.id,
        templateItemId: conductor.id,
        assigneeId: alain.member,
        congregationId,
      },
    })
    await tx.event.update({ where: { id: made.id }, data: { contentChangedAt: null } })
    return { id: made.id, schedule: schedule.id, item: item.id }
  }
  return { ...f, event }
}

type Fixture = Awaited<ReturnType<typeof fixture>>

const change = (
  tx: Tx,
  f: Fixture,
  input: Partial<Parameters<typeof changeRepetition>[2]> & { from: string },
  rule = f.rule,
) =>
  changeRepetition(
    tx,
    rule,
    {
      weekDay: 3,
      startTime: '09:30',
      endTime: '11:00',
      name: null,
      fieldValues: { [f.place]: { value: 'Salle', memberId: null } },
      assignees: { [f.conductor]: { kind: 'person', id: f.alain.member } },
      movePrepared: false,
      ...input,
    },
    { congregationId: f.congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW },
  )

async function eventsOf(tx: Tx, f: Fixture) {
  const rows = await tx.event.findMany({
    where: { templateId: f.kind },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      startDate: true,
      recurrenceRuleId: true,
      occurrenceDay: true,
      changedOnce: true,
      contentChangedAt: true,
      origin: true,
    },
  })
  return rows.map(row => ({
    id: row.id,
    name: row.name,
    at: `${dayOf(row.startDate, PARIS)} ${row.startDate.toLocaleTimeString('fr-FR', { timeZone: PARIS, hour: '2-digit', minute: '2-digit' })}`,
    rule: row.recurrenceRuleId,
    stands: row.occurrenceDay,
    own: row.changedOnce,
    untouched: row.origin === 'job' && row.contentChangedAt == null && !row.changedOnce,
  }))
}

const rulesOf = (tx: Tx, f: Fixture) =>
  tx.recurrenceRule.findMany({
    where: { eventKindId: f.kind },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      weekDay: true,
      startTime: true,
      endTime: true,
      validFrom: true,
      validUntil: true,
      generatedUntil: true,
      name: true,
    },
  })

describe('changeRepetition, from a date', () => {
  it('ends it the day before and starts another, its untouched events following, the others staying', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const before = await f.event('2026-12-02')
      const untouched = await f.event('2026-12-09')
      const prepared = await f.event('2026-12-16')
      await tx.item.update({ where: { id: prepared.item }, data: { name: 'Conducteur et lecteur' } })
      const own = await f.event('2026-12-23', { terms: { startTime: '14:00', endTime: '15:00' } })
      await tx.event.update({ where: { id: own.id }, data: { changedOnce: true } })
      const counted = await f.event('2026-12-30')
      await tx.attendance.create({ data: { eventId: counted.id, inPerson: 10, congregationId } })
      const result = await change(tx, f, { from: '2026-12-09', weekDay: 1, startTime: '10:00', endTime: '11:30' })
      return {
        f,
        result,
        ids: { before, untouched, prepared, own, counted },
        events: await eventsOf(tx, f),
        rules: await rulesOf(tx, f),
      }
    })
    const [old, next] = o.rules
    expect(old).toMatchObject({ id: o.f.rule, weekDay: 3, validFrom: '2026-11-04', validUntil: '2026-12-13' })
    // Monday 7 is before the 9th: that week keeps its Wednesday, and Mondays start on the 14th.
    expect(next).toMatchObject({
      weekDay: 1,
      startTime: '10:00',
      endTime: '11:30',
      validFrom: '2026-12-14',
      validUntil: null,
    })
    expect(o.result).toMatchObject({ id: next?.id, moved: 0, left: 1, dropped: 0 })
    // Those that stay are exceptions of the one that takes over, standing for their week's Monday there; the counted one
    // stays its own day's, so nothing offers to move it.
    expect(o.events.map(event => [event.at, event.rule, event.stands, event.own])).toEqual([
      ['2026-12-02 09:30', old?.id, '2026-12-02', false],
      ['2026-12-09 09:30', old?.id, '2026-12-09', false],
      ['2026-12-16 09:30', next?.id, '2026-12-14', true],
      ['2026-12-23 14:00', next?.id, '2026-12-21', true],
      ['2026-12-30 09:30', old?.id, '2026-12-30', false],
    ])
  })

  it('moves the untouched, and the prepared when asked, each in its own week, still untouched and its own name kept', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-09')
      const prepared = await f.event('2026-12-16')
      await tx.item.update({ where: { id: prepared.item }, data: { name: 'Conducteur et lecteur' } })
      const result = await change(tx, f, {
        from: '2026-12-07',
        weekDay: 1,
        startTime: '10:00',
        endTime: '11:30',
        name: 'Visio',
        movePrepared: true,
      })
      return { f, result, events: await eventsOf(tx, f), rules: await rulesOf(tx, f) }
    })
    expect(o.rules.map(rule => [rule.validFrom, rule.validUntil])).toEqual([
      ['2026-11-04', '2026-12-06'],
      ['2026-12-07', null],
    ])
    expect(o.events.map(event => [event.at, event.rule, event.stands, event.name, event.untouched])).toEqual([
      ['2026-12-07 10:00', o.rules[1]?.id, '2026-12-07', 'Visio', true],
      ['2026-12-14 10:00', o.rules[1]?.id, '2026-12-14', 'Visio', false],
    ])
    expect(o.result).toMatchObject({ moved: 2, left: 0, dropped: 0 })
    expect(audited).toContainEqual(
      expect.objectContaining({
        action: 'recurrence_rule.updated',
        entityId: o.f.rule,
        metadata: expect.objectContaining({ from: '2026-12-07', moved: 2, replacedBy: o.rules[1]?.id }),
      }),
    )
  })

  it('keeps its end and the repetition that takes over from it', async () => {
    const rules = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2027-03-31' })
      await change(tx, f, { from: '2026-12-09', startTime: '10:00', endTime: '11:30' })
      return rulesOf(tx, f)
    })
    expect(rules.map(rule => [rule.validFrom, rule.validUntil])).toEqual([
      ['2026-11-04', '2026-12-08'],
      ['2026-12-09', '2027-03-31'],
    ])
  })

  it('changes it in place from its first day or before: no second repetition', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2026-12-09' })
      await f.event('2026-12-09')
      await f.event('2026-12-16')
      const result = await change(tx, f, { from: '2026-12-02', weekDay: 5 })
      return { f, result, events: await eventsOf(tx, f), rules: await rulesOf(tx, f) }
    })
    expect(o.rules).toMatchObject([{ id: o.f.rule, weekDay: 5, validFrom: '2026-12-09', validUntil: null }])
    expect(o.result).toMatchObject({ id: o.f.rule, moved: 2 })
    expect(o.events.map(event => [event.at, event.stands])).toEqual([
      ['2026-12-11 09:30', '2026-12-11'],
      ['2026-12-18 09:30', '2026-12-18'],
    ])
  })

  it('drops an untouched event when the kind has one of its own at the new exact hours', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const dropped = await f.event('2026-12-16')
      await tx.event.create({
        data: {
          name: 'À part',
          templateId: f.kind,
          origin: 'manual',
          startDate: combineLocalDateTime('2026-12-14', '09:30', PARIS),
          endDate: combineLocalDateTime('2026-12-14', '11:00', PARIS),
          congregationId,
        },
      })
      const result = await change(tx, f, { from: '2026-12-14', weekDay: 1 })
      return { dropped, result, events: await eventsOf(tx, f) }
    })
    expect(o.result).toMatchObject({ moved: 0, dropped: 1 })
    expect(o.events.map(event => event.name)).toEqual(['À part'])
  })
})

describe('changeRepetition, then the job', () => {
  const run = (tx: Tx, f: Fixture) =>
    extendRecurringEvents(tx, { congregationId: f.congregationId, timeZone: PARIS, now: NOW })

  /** Every Wednesday made up to the mark, but `without`; the change; then the job: the weeks and days there are. */
  function weeks(rule: RuleData, without: string[], to: number, from = '2026-12-07') {
    return inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, rule)
      const mark = rule.generatedUntil ?? ''
      for (let day = '2026-12-02'; day <= mark; day = addDays(day, 1)) {
        const weekDay = new Date(`${day}T12:00:00Z`).getUTCDay()
        if (weekDay === (rule.weekDay ?? 3) && !without.includes(day)) await f.event(day)
      }
      await change(tx, f, { from, weekDay: to })
      await run(tx, f)
      return (await eventsOf(tx, f)).map(event => event.at.slice(0, 10))
    })
  }

  // The mark is a day, and events go by week: kept as it is, it would leave the week of 25 January without an event.
  it('makes the week the old weekday had yet to make', async () => {
    const days = await weeks({ weekDay: 4, generatedUntil: '2027-01-26' }, [], 1)
    expect(days.slice(-2)).toEqual(['2027-01-18', '2027-01-25'])
    expect(new Set(days).size).toBe(days.length)
  })

  it('never brings back a week deleted by hand', async () => {
    // Monday to Thursday: the last week made is 25 January, whose Monday was deleted.
    const days = await weeks({ weekDay: 1, generatedUntil: '2027-01-26' }, ['2027-01-25', '2026-12-14'], 4)
    expect(days).not.toContain('2027-01-28')
    expect(days).not.toContain('2026-12-17')
    expect(days).toContain('2026-12-24')
  })

  it('leaves no week out when changed in place, its mark following', async () => {
    const days = await weeks(
      { weekDay: 4, validFrom: '2026-12-04', generatedUntil: '2027-01-26' },
      ['2026-12-03'],
      1,
      '2026-12-04',
    )
    expect(days[0]).toBe('2026-12-07')
    expect(days.slice(-2)).toEqual(['2027-01-18', '2027-01-25'])
  })

  it('keeps that week’s event when the new weekday falls before its first day', async () => {
    const days = await weeks({ weekDay: 4, validFrom: '2026-12-03', generatedUntil: '2027-01-26' }, [], 1, '2026-12-03')
    expect(days.slice(0, 2)).toEqual(['2026-12-03', '2026-12-07'])
  })

  // A meeting prepared further ahead than the job has made, linked at its exact hours: it stays, and its week is its.
  it.each([
    ['another day', { weekDay: 1 }],
    ['other hours', { startTime: '10:00', endTime: '11:30' }],
  ])('makes no second event in a week whose event stayed, beyond its mark, on %s', async (_label, to) => {
    const days = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { generatedUntil: '2026-12-31' })
      for (const day of ['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23', '2026-12-30']) await f.event(day)
      const far = await f.event('2027-01-20')
      await tx.item.update({ where: { id: far.item }, data: { name: 'Conducteur et lecteur' } })
      await change(tx, f, { from: '2026-12-14', ...to })
      await run(tx, f)
      return (await eventsOf(tx, f)).map(event => event.at.slice(0, 10))
    })
    const week = days.filter(day => day >= '2027-01-18' && day <= '2027-01-24')
    expect(week).toEqual(['2027-01-20'])
    expect(days.at(-1)! > '2027-01-24').toBe(true)
  })

  it('makes nothing twice', async () => {
    const days = await weeks({ weekDay: 3, generatedUntil: '2027-01-30' }, [], 5)
    expect(days).toHaveLength(new Set(days).size)
    expect(days.slice(0, 2)).toEqual(['2026-12-02', '2026-12-11'])
    expect(days.at(-1)).toBe('2027-01-29')
  })
})

describe('changeRepetition, its values', () => {
  it('gives its events the new answers and people, but what an event holds of its own', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const follows = await f.event('2026-12-09')
      const own = await f.event('2026-12-16')
      await tx.eventFieldValue.updateMany({ where: { eventId: own.id }, data: { value: 'Annexe' } })
      await tx.item.update({ where: { id: own.item }, data: { assigneeId: null } })
      await change(tx, f, {
        from: '2026-12-09',
        fieldValues: { [f.place]: { value: 'Zoom', memberId: null } },
        assignees: { [f.conductor]: { kind: 'person', id: f.julien.member } },
        movePrepared: true,
      })
      const held = async (event: { id: number; item: number }) => ({
        place: (await tx.eventFieldValue.findFirst({ where: { eventId: event.id } }))?.value,
        conductor: (await tx.item.findFirstOrThrow({ where: { id: event.item } })).assigneeId,
      })
      return { f, follows: await held(follows), own: await held(own), events: await eventsOf(tx, f) }
    })
    expect(o.follows).toEqual({ place: 'Zoom', conductor: o.f.julien.member })
    expect(o.own).toEqual({ place: 'Annexe', conductor: null })
    // As the system: the first still follows the next change by itself.
    expect(o.events.map(event => event.untouched)).toEqual([true, false])
  })

  it('gives a prepared event that does not move the new values without asking, still its repetition’s', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const prepared = await f.event('2026-12-09')
      await tx.item.update({ where: { id: prepared.item }, data: { name: 'Conducteur et lecteur' } })
      const result = await change(tx, f, { from: '2026-12-09', name: 'Visio' })
      return { result, events: await eventsOf(tx, f), rules: await rulesOf(tx, f) }
    })
    expect(o.result).toMatchObject({ moved: 0, left: 0 })
    expect(o.events).toMatchObject([{ name: 'Visio', rule: o.rules[1]?.id, own: false }])
  })

  it('takes an answer or a person away when the repetition no longer has one', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const event = await f.event('2026-12-09')
      await change(tx, f, { from: '2026-12-09', fieldValues: {}, assignees: {} })
      return {
        answers: await tx.eventFieldValue.count({ where: { eventId: event.id } }),
        conductor: (await tx.item.findFirstOrThrow({ where: { id: event.item } })).assigneeId,
      }
    })
    expect(o).toEqual({ answers: 0, conductor: null })
  })

  // The job leaves a slot it has nobody for; that is nobody's choice, on an event no one touched.
  it('gives the new person the events made after the one replaced left', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const open = await f.event('2026-12-09', { status: 'draft' })
      await tx.item.update({ where: { id: open.item }, data: { assigneeId: null } })
      await tx.eventFieldValue.deleteMany({ where: { eventId: open.id } })
      await tx.event.update({ where: { id: open.id }, data: { contentChangedAt: null } })
      await change(tx, f, {
        from: '2026-12-09',
        fieldValues: { [f.place]: { value: 'Zoom', memberId: null } },
        assignees: { [f.conductor]: { kind: 'person', id: f.julien.member } },
      })
      return {
        f,
        conductor: (await tx.item.findFirstOrThrow({ where: { id: open.item } })).assigneeId,
        place: (await tx.eventFieldValue.findFirst({ where: { eventId: open.id } }))?.value,
        status: (await tx.schedule.findFirstOrThrow({ where: { id: open.schedule } })).status,
      }
    })
    expect(o).toMatchObject({ conductor: o.f.julien.member, place: 'Zoom', status: 'published' })
  })

  // A duty Réglages took out of the form is not shown, so not cleared either: its people stay.
  it('gives the events that follow a group or a text the repetition now names, a holder given by hand staying', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const follows = await f.event('2026-12-09')
      const own = await f.event('2026-12-16')
      const leader = await tx.member.create({ data: { firstname: 'L', lastname: 'LEADER', congregationId } })
      const group = await tx.publisherGroup.create({
        data: { name: 'Groupe 3', adress: '', responsibleId: leader.id, congregationId },
      })
      await tx.templateItem.update({ where: { id: f.conductor }, data: { allowsGroup: true } })
      await tx.item.update({ where: { id: own.item }, data: { assigneeId: null, assigneeText: 'Hors congrégation' } })
      await change(tx, f, { from: '2026-12-09', assignees: { [f.conductor]: { kind: 'group', id: group.id } } })
      const held = async (event: { item: number }) => {
        const item = await tx.item.findFirstOrThrow({ where: { id: event.item } })
        return { person: item.assigneeId, group: item.assigneeGroupId, text: item.assigneeText }
      }
      return { group: group.id, follows: await held(follows), own: await held(own) }
    })
    expect(o.follows).toEqual({ person: null, group: o.group, text: null })
    expect(o.own).toEqual({ person: null, group: null, text: 'Hors congrégation' })
  })

  it('keeps the people of a duty its form no longer shows', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const event = await f.event('2026-12-09')
      await tx.eventKindScheduleTemplate.updateMany({ where: { eventKindId: f.kind }, data: { inForm: false } })
      await change(tx, f, { from: '2026-12-09', startTime: '10:00', endTime: '11:30', assignees: {} })
      const rules = await tx.recurrenceRule.findMany({ where: { eventKindId: f.kind }, orderBy: { id: 'asc' } })
      return {
        f,
        conductor: (await tx.item.findFirstOrThrow({ where: { id: event.item } })).assigneeId,
        kept: rules.at(-1)?.assignees,
      }
    })
    expect(o.conductor).toBe(o.f.alain.member)
    expect(o.kept).toEqual({ [o.f.conductor]: o.f.alain.member })
  })

  // A schedule with a slot the repetition leaves open is a draft, as the job would have made it.
  it('makes a draft again of a schedule the job published and the repetition no longer fills, not of a prepared one', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const untouched = await f.event('2026-12-09')
      const prepared = await f.event('2026-12-16')
      await tx.item.update({ where: { id: prepared.item }, data: { name: 'Conducteur et lecteur' } })
      await change(tx, f, { from: '2026-12-09', assignees: {} })
      const status = async (id: number) => (await tx.schedule.findFirstOrThrow({ where: { id } })).status
      return { untouched: await status(untouched.schedule), prepared: await status(prepared.schedule) }
    })
    expect(o).toEqual({ untouched: 'draft', prepared: 'published' })
  })

  it('never moves an event past its end', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-30' })
      await f.event('2026-12-23')
      await f.event('2026-12-30')
      await change(tx, f, { from: '2026-12-21', weekDay: 5 })
      return (await eventsOf(tx, f)).map(event => [event.at.slice(0, 10), event.own])
    })
    expect(o).toEqual([
      ['2026-12-25', false],
      ['2026-12-30', true],
    ])
  })

  it('counts an event that falls past the new end as left, and moves the others', async () => {
    const result = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-30' })
      await f.event('2026-12-23')
      await f.event('2026-12-30')
      return change(tx, f, { from: '2026-12-21', weekDay: 5 })
    })
    expect(result).toMatchObject({ moved: 1, left: 1, dropped: 0 })
  })

  it('keeps the mark of a repetition that made nothing before its first day, for the one that takes over', async () => {
    const rules = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { generatedUntil: '2026-10-28' })
      await change(tx, f, { from: '2026-12-14', weekDay: 1 })
      return rulesOf(tx, f)
    })
    expect(rules[1]).toMatchObject({ generatedUntil: '2026-10-28' })
  })

  it('reads the absences of the new day', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const event = await f.event('2026-12-09')
      await tx.absence.create({
        data: {
          memberId: f.alain.member,
          startDate: combineLocalDateTime('2026-12-07', '00:00', PARIS),
          endDate: combineLocalDateTime('2026-12-07', '23:59', PARIS),
          congregationId,
        },
      })
      await change(tx, f, { from: '2026-12-07', weekDay: 1 })
      return (await tx.item.findFirstOrThrow({ where: { id: event.item } })).hasConflict
    })
    expect(o).toBe(true)
  })

  it('publishes a duties schedule it now fills, as the job does, and leaves a prepared one as it is', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await tx.recurrenceRule.update({ where: { id: f.rule }, data: { assignees: {} } })
      const open = await f.event('2026-12-09', { status: 'draft' })
      const prepared = await f.event('2026-12-16', { status: 'draft' })
      await tx.item.updateMany({ where: { id: { in: [open.item, prepared.item] } }, data: { assigneeId: null } })
      await tx.event.update({ where: { id: open.id }, data: { contentChangedAt: null } })
      await change(tx, f, { from: '2026-12-09', movePrepared: true })
      const status = async (id: number) => (await tx.schedule.findFirstOrThrow({ where: { id } })).status
      return { open: await status(open.schedule), prepared: await status(prepared.schedule) }
    })
    expect(o).toEqual({ open: 'published', prepared: 'draft' })
  })
})

describe('changeRepetition, who is told', () => {
  const notices = async (tx: Tx) =>
    (
      await tx.notificationEvent.findMany({
        where: { status: 'pending' },
        orderBy: { id: 'asc' },
        select: { type: true, entityType: true, entityId: true, recipientId: true, payload: true },
      })
    ).map(notice => ({ ...notice, payload: JSON.parse(String(notice.payload)) as Record<string, unknown> }))

  it('tells each person of a published schedule once, with all their moved assignments', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const first = await f.event('2026-12-09')
      const second = await f.event('2026-12-16')
      const draft = await f.event('2026-12-23', { status: 'draft' })
      // Not the repetition's own person: Julien, given by hand on each.
      await tx.item.updateMany({
        where: { id: { in: [first.item, second.item, draft.item] } },
        data: { assigneeId: f.julien.member },
      })
      await change(tx, f, { from: '2026-12-07', weekDay: 1, startTime: '10:00', endTime: '11:30', movePrepared: true })
      return { f, notices: await notices(tx) }
    })
    const moved = o.notices.filter(notice => notice.type === 'programme.assignment.moved')
    expect(moved).toHaveLength(1)
    expect(moved[0]).toMatchObject({ entityType: 'RecurrenceRule', recipientId: o.f.julien.account })
    expect(moved[0]?.payload).toMatchObject({
      eventName: 'Prédication',
      moves: [
        {
          assignmentName: 'Conducteur',
          before: expect.stringContaining('9 déc'),
          after: expect.stringContaining('7 déc'),
        },
        {
          assignmentName: 'Conducteur',
          before: expect.stringContaining('16 déc'),
          after: expect.stringContaining('14 déc'),
        },
      ],
    })
  })

  // A person is told of their published assignments, as a publication by hand tells them, never of being named (user,
  // 2026-12-04).
  it('tells the person it names of their published assignments it moves, as anybody else', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-09')
      await f.event('2026-12-16', { status: 'draft' })
      await change(tx, f, { from: '2026-12-07', weekDay: 1 })
      return { f, notices: await notices(tx) }
    })
    // The second one’s schedule is filled by the repetition, untouched: published as it moves, so it is told as new.
    const moved = o.notices.filter(notice => notice.type === 'programme.assignment.moved')
    expect(moved.map(notice => notice.recipientId)).toEqual([o.f.alain.account])
    expect(moved[0]?.payload.moves).toHaveLength(1)
  })

  it('tells who is named in place of another of each published date, and that other, each in one batch', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const first = await f.event('2026-12-09')
      const second = await f.event('2026-12-16')
      // Prepared: its person is replaced, and its schedule stays a draft, which tells nobody.
      const draft = await f.event('2026-12-23', { status: 'draft' })
      await tx.item.update({ where: { id: draft.item }, data: { name: 'Conducteur et lecteur' } })
      const renamed = await change(tx, f, { from: '2026-12-09', name: 'Visio' })
      const afterName = await notices(tx)
      const id = renamed != null && 'id' in renamed ? renamed.id : 0
      const changed = await change(
        tx,
        f,
        { from: '2026-12-09', name: 'Visio', assignees: { [f.conductor]: { kind: 'person', id: f.julien.member } } },
        id,
      )
      return {
        f,
        afterName,
        items: [first.item, second.item],
        rule: changed != null && 'id' in changed ? changed.id : 0,
        notices: await notices(tx),
        leaving: await tx.notificationEvent.findMany({ where: { status: 'pending' }, select: { debounceUntil: true } }),
      }
    })
    expect(o.afterName).toEqual([])
    const told = (type: string) =>
      o.notices
        .filter(notice => notice.type === type)
        .map(notice => [notice.entityType, notice.entityId, notice.recipientId, notice.payload.batch])
    expect(told('programme.assignment.assigned')).toEqual(
      o.items.map(item => ['Item', item, o.f.julien.account, `recurrence:${o.rule}`]),
    )
    expect(told('programme.assignment.unassigned')).toEqual(
      o.items.map(item => ['Item', item, o.f.alain.account, `recurrence:${o.rule}`]),
    )
    expect(o.notices).toHaveLength(4)
    // They leave together: one e-mail each.
    expect(new Set(o.leaving.map(notice => notice.debounceUntil?.getTime())).size).toBe(1)
  })

  it('tells nobody of a change put back within the half hour', async () => {
    const told = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-09')
      const to = (memberId: number, rule: number) =>
        change(tx, f, { from: '2026-12-09', assignees: { [f.conductor]: { kind: 'person', id: memberId } } }, rule)
      const first = await to(f.julien.member, f.rule)
      const id = first != null && 'id' in first ? first.id : 0
      const between = (await notices(tx)).length
      await to(f.alain.member, id)
      return { between, after: await notices(tx) }
    })
    expect(told).toEqual({ between: 2, after: [] })
  })

  it('tells the new date to who is put back on an assignment moved meanwhile', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-09')
      const to = { from: '2026-12-07', weekDay: 1 }
      const first = await change(tx, f, {
        ...to,
        assignees: { [f.conductor]: { kind: 'person', id: f.julien.member } },
      })
      await change(
        tx,
        f,
        { ...to, assignees: { [f.conductor]: { kind: 'person', id: f.alain.member } } },
        first && 'id' in first ? first.id : 0,
      )
      return { f, notices: await notices(tx) }
    })
    expect(o.notices.map(notice => [notice.type, notice.recipientId, notice.payload.eventDate])).toEqual([
      ['programme.assignment.assigned', o.f.alain.account, 'lundi 7 décembre'],
    ])
  })

  // Their first notice still waits: it leaves with the new date, and no move is told.
  it('tells who was just given an assignment its new date when it moves meanwhile, once', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-09')
      const given = await change(tx, f, {
        from: '2026-12-07',
        assignees: { [f.conductor]: { kind: 'person', id: f.julien.member } },
      })
      const id = given != null && 'id' in given ? given.id : 0
      await change(
        tx,
        f,
        { from: '2026-12-07', weekDay: 1, assignees: { [f.conductor]: { kind: 'person', id: f.julien.member } } },
        id,
      )
      return { f, notices: await notices(tx) }
    })
    expect(o.notices.map(notice => [notice.type, notice.recipientId, notice.payload.eventDate])).toEqual([
      ['programme.assignment.unassigned', o.f.alain.account, 'mercredi 9 décembre'],
      ['programme.assignment.assigned', o.f.julien.account, 'lundi 7 décembre'],
    ])
  })

  // Its week's new day already has an event of the kind: the one it made goes, with what its person held.
  it('tells the person of an event it drops', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-09')
      await tx.event.create({
        data: {
          name: 'Prédication',
          templateId: f.kind,
          origin: 'manual',
          startDate: combineLocalDateTime('2026-12-07', '09:30', PARIS),
          endDate: combineLocalDateTime('2026-12-07', '11:00', PARIS),
          congregationId,
        },
      })
      const changed = await change(tx, f, { from: '2026-12-07', weekDay: 1 })
      return { f, changed, notices: await notices(tx) }
    })
    expect(o.changed).toMatchObject({ dropped: 1 })
    expect(o.notices.map(notice => [notice.type, notice.recipientId, notice.payload.eventDate])).toEqual([
      ['programme.assignment.unassigned', o.f.alain.account, 'mercredi 9 décembre'],
    ])
  })

  it('does not tell a person replaced of an assignment they had not heard of yet', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const event = await f.event('2026-12-09')
      await waitingAssigned(tx, congregationId, { type: 'Item', id: event.item }, f.alain.account)
      await change(tx, f, { from: '2026-12-09', assignees: { [f.conductor]: { kind: 'person', id: f.julien.member } } })
      return { f, notices: await notices(tx) }
    })
    expect(o.notices.map(notice => [notice.type, notice.recipientId])).toEqual([
      ['programme.assignment.assigned', o.f.julien.account],
    ])
  })

  it('moved and given to another: who had it is told of the old date, who has it of the new one, neither of a move', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-09')
      await change(tx, f, {
        from: '2026-12-07',
        weekDay: 1,
        assignees: { [f.conductor]: { kind: 'person', id: f.julien.member } },
      })
      return { f, notices: await notices(tx) }
    })
    expect(o.notices.map(notice => [notice.type, notice.recipientId, notice.payload.eventDate])).toEqual([
      ['programme.assignment.unassigned', o.f.alain.account, 'mercredi 9 décembre'],
      ['programme.assignment.assigned', o.f.julien.account, 'lundi 7 décembre'],
    ])
  })

  it('tells who a schedule it now fills is published for', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await tx.recurrenceRule.update({ where: { id: f.rule }, data: { assignees: {} } })
      const open = await f.event('2026-12-09', { status: 'draft' })
      await tx.item.updateMany({ where: { id: open.item }, data: { assigneeId: null } })
      await tx.event.update({ where: { id: open.id }, data: { contentChangedAt: null } })
      await change(tx, f, { from: '2026-12-09' })
      return { f, notices: await notices(tx) }
    })
    expect(o.notices.map(notice => [notice.type, notice.recipientId, notice.payload.eventDate])).toEqual([
      ['programme.assignment.assigned', o.f.alain.account, 'mercredi 9 décembre'],
    ])
  })

  // As « Repasser en brouillon » does: what still waits goes, and nobody is told.
  it('forgets what waits for a schedule that goes back to a draft, telling nobody', async () => {
    const told = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const event = await f.event('2026-12-09')
      const second = await tx.templateItem.create({
        data: { name: 'Second conducteur', scheduleTemplateId: f.template, congregationId },
      })
      await tx.recurrenceRule.update({
        where: { id: f.rule },
        data: { assignees: { [f.conductor]: f.alain.member, [second.id]: f.julien.member } },
      })
      const other = await tx.item.create({
        data: {
          name: 'Second conducteur',
          eventId: event.id,
          scheduleId: event.schedule,
          templateItemId: second.id,
          assigneeId: f.julien.member,
          congregationId,
        },
      })
      await tx.event.update({ where: { id: event.id }, data: { contentChangedAt: null } })
      await waitingAssigned(tx, congregationId, { type: 'Item', id: event.item }, f.alain.account)
      await waitingAssigned(tx, congregationId, { type: 'Item', id: other.id }, f.julien.account)
      // The second conductor is no longer named: the schedule is open again.
      await change(tx, f, { from: '2026-12-09' })
      const schedule = await tx.schedule.findFirstOrThrow({ where: { id: event.schedule } })
      return { status: schedule.status, notices: await notices(tx) }
    })
    expect(told).toEqual({ status: 'draft', notices: [] })
  })

  it('tells nobody who is named while no event of theirs is published', async () => {
    const told = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2026-12-09' })
      await change(tx, f, { from: '2026-12-09', assignees: { [f.conductor]: { kind: 'person', id: f.julien.member } } })
      return notices(tx)
    })
    expect(told).toEqual([])
  })

  // Prepared at other hours than its repetition's: putting it back moves it, though the rhythm does not change.
  it('tells the repetition’s own person of an event it moves when its rhythm does not change', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const prepared = await f.event('2026-12-09', { terms: { startTime: '14:00', endTime: '15:00' } })
      await tx.item.update({ where: { id: prepared.item }, data: { name: 'Conducteur et lecteur' } })
      await change(tx, f, { from: '2026-12-09', name: 'Visio', movePrepared: true })
      return { f, notices: await notices(tx) }
    })
    expect(o.notices.map(notice => [notice.type, notice.recipientId])).toEqual([
      ['programme.assignment.moved', o.f.alain.account],
    ])
  })

  it('tells nobody of an event that stays', async () => {
    const told = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await tx.recurrenceRule.update({ where: { id: f.rule }, data: { assignees: {} } })
      const left = await f.event('2026-12-09')
      await tx.item.update({ where: { id: left.item }, data: { assigneeId: f.julien.member } })
      await change(tx, f, { from: '2026-12-07', weekDay: 1, assignees: {} })
      return notices(tx)
    })
    expect(told).toEqual([])
  })
})

describe('changeRepetition, its format', () => {
  it('gives the events that follow it the new format, an event’s own format staying', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const follows = await f.event('2026-12-09')
      const own = await f.event('2026-12-16')
      await tx.event.update({ where: { id: own.id }, data: { format: 'Remote' } })
      await change(tx, f, { from: '2026-12-09', format: 'OnSite' })
      const formatOf = async (id: number) => (await tx.event.findFirstOrThrow({ where: { id } })).format
      return { followsFormat: await formatOf(follows.id), ownFormat: await formatOf(own.id) }
    })
    expect(o).toEqual({ followsFormat: 'OnSite', ownFormat: 'Remote' })
  })

  it('counts a change of format alone as a change: the repetition that takes over holds it', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const result = await change(tx, f, { from: '2026-12-09', format: 'Hybrid' })
      const rules = await tx.recurrenceRule.findMany({
        where: { eventKindId: f.kind },
        orderBy: { id: 'asc' },
        select: { format: true },
      })
      return { result, rules }
    })
    expect(o.result).toMatchObject({ from: '2026-12-09' })
    expect(o.rules.map(rule => rule.format)).toEqual([null, 'Hybrid'])
  })

  it('keeps the stored format when the form gives none', async () => {
    const rules = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { format: 'Hybrid' })
      await change(tx, f, { from: '2026-12-09', name: 'Visio' })
      return tx.recurrenceRule.findMany({
        where: { eventKindId: f.kind },
        orderBy: { id: 'asc' },
        select: { format: true },
      })
    })
    expect(rules.map(rule => rule.format)).toEqual(['Hybrid', 'Hybrid'])
  })
})

describe('changeRepetition, what it refuses', () => {
  it.each([
    ['a date gone by', { from: '2026-11-29' }, {}, 'from'],
    ['a date after its end', { from: '2027-01-01' }, { validUntil: '2026-12-31' }, 'from'],
    ['one that has ended', { from: '2026-12-01' }, { validUntil: '2026-11-29' }, 'ended'],
  ])('%s, changing nothing', async (_label, input, rule, reason) => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, rule)
      const result = await change(tx, f, { ...input, weekDay: 1 })
      return { result, rules: await rulesOf(tx, f) }
    })
    expect(o.result).toEqual({ refused: reason })
    expect(o.rules).toMatchObject([{ weekDay: 3 }])
    expect(audited).toEqual([])
  })

  it('a save changing nothing: no second repetition', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const result = await change(tx, f, { from: '2026-12-09' })
      return { f, result, rules: await rulesOf(tx, f) }
    })
    expect(o.result).toEqual({ id: o.f.rule, from: null, moved: 0, left: 0, dropped: 0 })
    expect(o.rules).toHaveLength(1)
    expect(audited).toEqual([])
  })

  it('a repetition of another congregation', async () => {
    const result = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      return change(tx, f, { from: '2026-12-09', weekDay: 1 }, f.rule + 1_000_000)
    })
    expect(result).toBeNull()
  })
})
