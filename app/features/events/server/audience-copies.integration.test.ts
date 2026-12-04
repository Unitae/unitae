import { afterAll, describe, expect, it } from 'vitest'
import { FOR_EVERYONE } from '~/features/events/model/audience'
import { type AudienceFixture, disconnectAudiences, inAudienceCongregation } from './audience.test-fixture'
import { changeRepetition } from './change-repetition.server'
import { duplicateTemplate } from './duplicate-template.server'
import {
  type AudienceHolder,
  audienceOf,
  setEventAudience,
  setKindAudience,
  writeAudience,
} from './event-audience.server'
import { changeEventKind } from './event-kind-change.server'
import { revertToRepetition } from './event-own-values.server'
import { updateTemplate } from './event-templates.server'
import { createFreeformProgramme } from './freeform-programme.server'
import { createProgrammeOnDay } from './programme-creation.server'
import { extendRecurringEvents, syncRecurringKinds } from './recurring-events.server'
import { createRepetition } from './repetition-writes.server'

// Where an audience goes by itself (spec D55, D57, D62, D80): a kind's default onto what is created of it, a repetition's
// onto its events, kept through a change from a date, a copy of the kind and the job's backfill. And where nothing
// private may become public: a change of kind, counting it. Rolled back.

afterAll(disconnectAudiences)

const ZONE = 'Europe/Paris'
const NOW = new Date('2027-01-01T12:00:00Z')

const ctxOf = ({ congregationId, actorId }: AudienceFixture) => ({ congregationId, actorId, timezone: ZONE })
const ruleCtx = (f: AudienceFixture) => ({ ...ctxOf(f), timeZone: ZONE, now: NOW })
const read = (f: AudienceFixture, holder: AudienceHolder) => audienceOf(f.db, holder, f.congregationId)
const nord = (f: AudienceFixture) => f.some({ groups: [f.groups[0]] })
const anciens = (f: AudienceFixture) => f.some({ roles: [f.roles[0]] })

/** Gives the fixture's repetition, and the event it already made, an audience, as the form would. */
async function held(f: AudienceFixture) {
  await writeAudience(f.db, { recurrenceRuleId: f.ruleId }, nord(f), f.congregationId)
  await writeAudience(f.db, { eventId: f.eventId }, nord(f), f.congregationId)
  await f.db.event.updateMany({
    where: { id: f.eventId, congregationId: f.congregationId },
    data: { contentChangedAt: null },
  })
}

const runJob = (f: AudienceFixture) =>
  extendRecurringEvents(f.db, { congregationId: f.congregationId, timeZone: ZONE, now: NOW } as never)

/** The kind's events in order, with who they are for and whether a person changed them. */
async function events(f: AudienceFixture, kindId = f.kindId) {
  const rows = await f.db.event.findMany({
    where: { templateId: kindId, congregationId: f.congregationId },
    orderBy: { startDate: 'asc' },
    select: { id: true, occurrenceDay: true, recurrenceRuleId: true },
  })
  return Promise.all(
    rows.map(async row => ({
      ...row,
      audience: await read(f, { eventId: row.id }),
      touched: await f.touched(row.id),
    })),
  )
}

const draft = {
  weekDay: 3,
  startTime: '19:30',
  endTime: '20:30',
  validFrom: '2027-01-01',
  validUntil: null,
  name: null,
  fieldValues: {},
  assignees: {},
}

const change = { ...draft, weekDay: 0, startTime: '09:30', endTime: '11:00', from: '2027-01-01', movePrepared: false }

describe('the recurring-events job', () => {
  it('makes its repetition’s events for its audience, untouched', async () => {
    const made = await inAudienceCongregation(async f => {
      await held(f)
      await runJob(f)
      return { events: await events(f), nord: nord(f) }
    })
    expect(made.events.length).toBeGreaterThan(4)
    for (const event of made.events) {
      expect(event.audience).toEqual(made.nord)
      expect(event.touched).toBe(false)
    }
  })

  it('leaves the audience of an event it finds there as it is', async () => {
    const found = await inAudienceCongregation(async f => {
      await held(f)
      await setEventAudience(f.db, f.eventId, anciens(f), ctxOf(f))
      await runJob(f)
      return { audience: await read(f, { eventId: f.eventId }), anciens: anciens(f) }
    })
    expect(found.audience).toEqual(found.anciens)
  })

  it('makes them private to nobody once its audience is all gone', async () => {
    const made = await inAudienceCongregation(async f => {
      await held(f)
      await f.db.publisherGroup.deleteMany({ where: { id: f.groups[0], congregationId: f.congregationId } })
      await runJob(f)
      return { events: await events(f), nobody: f.some({}) }
    })
    for (const event of made.events) expect(event.audience).toEqual(made.nobody)
  })

  // Only a restore of an older archive gives a kind its first repetition now (8a-3a): it copies the kind's default.
  it('gives the repetition a restore of an older archive makes that kind’s default', async () => {
    const made = await inAudienceCongregation(async f => {
      const kind = await f.db.eventTemplate.create({
        data: {
          name: 'Ancien',
          key: `old-${f.kindId}`,
          weekDay: 2,
          isRecurring: true,
          startTime: '19:00',
          endTime: '20:00',
          congregationId: f.congregationId,
        },
      })
      await setKindAudience(f.db, kind.id, anciens(f), ctxOf(f))
      await syncRecurringKinds(
        f.db,
        { congregationId: f.congregationId, timeZone: ZONE, now: NOW },
        new Map([[kind.id, { weekDay: 2, startTime: '19:00', endTime: '20:00', generatedUntil: null }]]),
      )
      await runJob(f)
      return { events: await events(f, kind.id), anciens: anciens(f) }
    })
    expect(made.events.length).toBeGreaterThan(0)
    for (const event of made.events) expect(event.audience).toEqual(made.anciens)
  })
})

describe('an event created by hand', () => {
  it('starts with its kind’s default', async () => {
    const created = await inAudienceCongregation(async f => {
      await setKindAudience(f.db, f.kindId, anciens(f), ctxOf(f))
      const event = await createProgrammeOnDay(f.db, { templateId: f.kindId, day: '2027-01-12' }, ctxOf(f))
      return { audience: await read(f, { eventId: event.id }), anciens: anciens(f) }
    })
    expect(created.audience).toEqual(created.anciens)
  })

  it('takes the audience its form gives instead, everyone included', async () => {
    const created = await inAudienceCongregation(async f => {
      await setKindAudience(f.db, f.kindId, anciens(f), ctxOf(f))
      const own = await createProgrammeOnDay(
        f.db,
        { templateId: f.kindId, day: '2027-01-12', audience: nord(f) },
        ctxOf(f),
      )
      const open = await createProgrammeOnDay(
        f.db,
        { templateId: f.kindId, day: '2027-01-13', audience: FOR_EVERYONE },
        ctxOf(f),
      )
      return {
        own: await read(f, { eventId: own.id }),
        open: await read(f, { eventId: open.id }),
        nord: nord(f),
      }
    })
    expect(created.own).toEqual(created.nord)
    expect(created.open).toEqual(FOR_EVERYONE)
  })

  it.each([
    ['naming nobody', (f: AudienceFixture) => f.some({})],
    ['a group of another congregation', (f: AudienceFixture) => f.some({ groups: [f.foreign.groupId] })],
  ])('is refused for an audience %s, creating nothing', async (_label, audience) => {
    const outcome = await inAudienceCongregation(async f => {
      const before = await f.db.event.count({ where: { congregationId: f.congregationId } })
      const refused = await createProgrammeOnDay(
        f.db,
        { templateId: f.kindId, day: '2027-01-12', audience: audience(f) },
        ctxOf(f),
      ).then(
        () => null,
        (error: { field?: string }) => error.field,
      )
      return { refused, created: (await f.db.event.count({ where: { congregationId: f.congregationId } })) - before }
    })
    expect(outcome).toEqual({ refused: 'audience', created: 0 })
  })

  it('without a type takes the audience its form gives', async () => {
    const created = await inAudienceCongregation(async f => {
      await f.db.eventTemplate.create({
        data: { name: 'Autre évènement', key: 'freeform', congregationId: f.congregationId },
      })
      const event = await createFreeformProgramme(
        f.db,
        { name: 'Préparation', day: '2027-01-12', startTime: '19:00', endTime: '20:00', audience: nord(f) } as never,
        ctxOf(f),
      )
      return { audience: await read(f, { eventId: event.id }), nord: nord(f) }
    })
    expect(created.audience).toEqual(created.nord)
  })
})

describe('a repetition', () => {
  it('starts with its kind’s default, or the audience its form gives', async () => {
    const made = await inAudienceCongregation(async f => {
      await setKindAudience(f.db, f.kindId, anciens(f), ctxOf(f))
      const byDefault = await createRepetition(f.db, f.kindId, draft, ctxOf(f))
      const own = await createRepetition(f.db, f.kindId, { ...draft, weekDay: 4, audience: nord(f) }, ctxOf(f))
      const ids = [byDefault, own].map(each => (each != null && 'id' in each ? each.id : 0))
      return {
        byDefault: await read(f, { recurrenceRuleId: ids[0] }),
        own: await read(f, { recurrenceRuleId: ids[1] }),
        expected: { byDefault: anciens(f), own: nord(f) },
      }
    })
    expect({ byDefault: made.byDefault, own: made.own }).toEqual(made.expected)
  })

  it('is refused for an audience on a kind counted for the averages, creating nothing', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await f.db.eventTemplate.updateMany({
        where: { id: f.kindId, congregationId: f.congregationId },
        data: { attendanceKind: 'midweek' },
      })
      const refused = await createRepetition(f.db, f.kindId, { ...draft, audience: nord(f) }, ctxOf(f))
      return { refused, rules: await f.db.recurrenceRule.count({ where: { congregationId: f.congregationId } }) }
    })
    expect(outcome).toEqual({ refused: { refused: 'counted' }, rules: 1 })
  })

  it('changed from a date keeps its audience on the one that takes over, and on its events', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await held(f)
      await runJob(f)
      const changed = await changeRepetition(
        f.db,
        f.ruleId,
        { ...change, startTime: '10:00', endTime: '11:30', from: '2027-01-15' },
        ruleCtx(f),
      )
      if (changed == null || !('id' in changed)) throw new Error('not changed')
      await runJob(f)
      return {
        split: changed.id !== f.ruleId,
        next: await read(f, { recurrenceRuleId: changed.id }),
        events: await events(f),
        nord: nord(f),
      }
    })
    expect(outcome.split).toBe(true)
    expect(outcome.next).toEqual(outcome.nord)
    for (const event of outcome.events) expect(event.audience).toEqual(outcome.nord)
  })

  it('with another audience from a date gives it to the events that follow, and to none before', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await held(f)
      await runJob(f)
      const changed = await changeRepetition(
        f.db,
        f.ruleId,
        { ...change, from: '2027-01-15', audience: anciens(f) },
        ruleCtx(f),
      )
      return { changed, events: await events(f), nord: nord(f), anciens: anciens(f) }
    })
    expect(outcome.changed).toMatchObject({ from: '2027-01-15' })
    const [before, after] = [
      outcome.events.filter(event => (event.occurrenceDay ?? '') < '2027-01-15'),
      outcome.events.filter(event => (event.occurrenceDay ?? '') >= '2027-01-15'),
    ]
    expect(before.length).toBeGreaterThan(0)
    expect(after.length).toBeGreaterThan(0)
    for (const event of before) expect(event.audience).toEqual(outcome.nord)
    for (const event of after) {
      expect(event.audience).toEqual(outcome.anciens)
      expect(event.touched).toBe(false)
    }
  })

  it('opened to everyone opens the events that follow it', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await held(f)
      await runJob(f)
      await changeRepetition(f.db, f.ruleId, { ...change, audience: FOR_EVERYONE }, ruleCtx(f))
      return events(f)
    })
    for (const event of outcome) {
      expect(event.audience).toEqual(FOR_EVERYONE)
      expect(event.touched).toBe(false)
    }
  })

  // D21: what one event changes for itself is its own.
  it('leaves an event its own audience', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await held(f)
      const own = f.some({ members: [f.members[2]] })
      await setEventAudience(f.db, f.eventId, own, ctxOf(f))
      await changeRepetition(f.db, f.ruleId, { ...change, audience: anciens(f), movePrepared: true }, ruleCtx(f))
      return { audience: await read(f, { eventId: f.eventId }), own }
    })
    expect(outcome.audience).toEqual(outcome.own)
  })

  it('that its form does not ask about keeps its audience', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await held(f)
      await changeRepetition(f.db, f.ruleId, { ...change, name: 'Autre nom' }, ruleCtx(f))
      return { rule: await read(f, { recurrenceRuleId: f.ruleId }), nord: nord(f) }
    })
    expect(outcome.rule).toEqual(outcome.nord)
  })

  it('refuses naming nobody, changing nothing', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await held(f)
      const refused = await changeRepetition(
        f.db,
        f.ruleId,
        { ...change, name: 'Autre nom', audience: f.some({}) },
        ruleCtx(f),
      )
      const rule = await f.db.recurrenceRule.findFirst({ where: { id: f.ruleId, congregationId: f.congregationId } })
      return { refused, name: rule?.name }
    })
    expect(outcome).toEqual({ refused: { refused: 'empty' }, name: null })
  })
})

describe('« revenir à la récurrence »', () => {
  it('puts an event’s audience back, and the event is no longer changed on its own', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await held(f)
      await setEventAudience(f.db, f.eventId, anciens(f), ctxOf(f))
      await f.db.event.updateMany({
        where: { id: f.eventId, congregationId: f.congregationId },
        data: { changedOnce: true },
      })
      const done = await revertToRepetition(f.db, f.eventId, 'audience', { ...ctxOf(f), timeZone: ZONE })
      const event = await f.db.event.findFirst({ where: { id: f.eventId, congregationId: f.congregationId } })
      return { done, audience: await read(f, { eventId: f.eventId }), own: event?.changedOnce, nord: nord(f) }
    })
    expect(outcome).toMatchObject({ done: true, own: false, audience: outcome.nord })
  })

  it('of something else leaves it changed on its own while its audience still is', async () => {
    const own = await inAudienceCongregation(async f => {
      await held(f)
      await setEventAudience(f.db, f.eventId, anciens(f), ctxOf(f))
      await f.db.event.updateMany({
        where: { id: f.eventId, congregationId: f.congregationId },
        data: { changedOnce: true, name: 'Autre nom' },
      })
      await revertToRepetition(f.db, f.eventId, 'name', { ...ctxOf(f), timeZone: ZONE })
      return (await f.db.event.findFirst({ where: { id: f.eventId, congregationId: f.congregationId } }))?.changedOnce
    })
    expect(own).toBe(true)
  })

  it('is refused on a kind counted for the averages, whose repetition is private', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await writeAudience(f.db, { recurrenceRuleId: f.ruleId }, nord(f), f.congregationId)
      await f.db.eventTemplate.updateMany({
        where: { id: f.kindId, congregationId: f.congregationId },
        data: { attendanceKind: 'midweek' },
      })
      const done = await revertToRepetition(f.db, f.eventId, 'audience', { ...ctxOf(f), timeZone: ZONE })
      return { done, audience: await read(f, { eventId: f.eventId }) }
    })
    expect(outcome).toEqual({ done: { refused: 'counted' }, audience: FOR_EVERYONE })
  })

  // What the repetition holds goes back as it holds it: someone it names who has left meanwhile, or nobody left at all.
  it('puts back a repetition’s audience naming someone who has left, or nobody left', async () => {
    const outcome = await inAudienceCongregation(async f => {
      const left = f.some({ groups: [f.groups[0]], members: [f.members[2]] })
      await writeAudience(f.db, { recurrenceRuleId: f.ruleId }, left, f.congregationId)
      await f.db.member.updateMany({ where: { id: f.members[2] }, data: { leftAt: new Date('2026-06-01') } })
      await setEventAudience(f.db, f.eventId, anciens(f), ctxOf(f))
      const back = await revertToRepetition(f.db, f.eventId, 'audience', { ...ctxOf(f), timeZone: ZONE })
      const leftAudience = await read(f, { eventId: f.eventId })
      const nobody = f.some({})
      await writeAudience(f.db, { recurrenceRuleId: f.ruleId }, nobody, f.congregationId)
      const backToNobody = await revertToRepetition(f.db, f.eventId, 'audience', { ...ctxOf(f), timeZone: ZONE })
      return { back, leftAudience, left, backToNobody, nobodyAudience: await read(f, { eventId: f.eventId }), nobody }
    })
    expect(outcome.back).toBe(true)
    expect(outcome.leftAudience).toEqual(outcome.left)
    expect(outcome.backToNobody).toBe(true)
    expect(outcome.nobodyAudience).toEqual(outcome.nobody)
  })
})

describe('a copy of a kind', () => {
  it('takes its default and its repetitions’ audiences', async () => {
    const copied = await inAudienceCongregation(async f => {
      await setKindAudience(f.db, f.kindId, anciens(f), ctxOf(f))
      await held(f)
      const copy = await duplicateTemplate(f.db, f.kindId, f.congregationId, f.actorId, {
        withRepetitions: true,
        today: '2027-01-01',
      } as never)
      if (copy == null) throw new Error('not copied')
      const rule = await f.db.recurrenceRule.findFirstOrThrow({
        where: { eventKindId: copy.id, congregationId: f.congregationId },
      })
      return {
        kind: await read(f, { eventKindId: copy.id }),
        rule: await read(f, { recurrenceRuleId: rule.id }),
        expected: { kind: anciens(f), rule: nord(f) },
      }
    })
    expect({ kind: copied.kind, rule: copied.rule }).toEqual(copied.expected)
  })
})

describe('nothing private becomes public', () => {
  const every = () => true

  it.each([
    ['midweek', { reason: 'restricted' }],
    ['weekend', { reason: 'restricted' }],
    ['separate', 'moved'],
    ['none', 'moved'],
  ])('moving a private event to a kind counted « %s »', async (attendanceKind, expected) => {
    const outcome = await inAudienceCongregation(async f => {
      await setEventAudience(f.db, f.eventId, nord(f), ctxOf(f))
      const other = await f.db.eventTemplate.create({
        data: { name: 'Autre', key: `other-${f.kindId}`, attendanceKind, congregationId: f.congregationId },
      })
      const change = { kindId: other.id, keep: [], remove: [], add: [] }
      const moved = await changeEventKind(f.db, every, f.actorId, f.eventId, change as never, f.congregationId)
      return {
        moved: moved != null && 'event' in moved ? 'moved' : moved,
        audience: await read(f, { eventId: f.eventId }),
        nord: nord(f),
      }
    })
    expect(outcome.moved).toEqual(expected)
    expect(outcome.audience).toEqual(outcome.nord)
  })

  it('moving an event for everyone to a counted kind goes through', async () => {
    const moved = await inAudienceCongregation(async f => {
      const other = await f.db.eventTemplate.create({
        data: { name: 'Autre', key: `other-${f.kindId}`, attendanceKind: 'midweek', congregationId: f.congregationId },
      })
      const change = { kindId: other.id, keep: [], remove: [], add: [] }
      return changeEventKind(f.db, every, f.actorId, f.eventId, change as never, f.congregationId)
    })
    expect(moved).toMatchObject({ event: expect.anything() })
  })

  it.each(['midweek', 'weekend'])('counting « %s » a kind with a private default is refused', async attendanceKind => {
    const outcome = await inAudienceCongregation(async f => {
      await setKindAudience(f.db, f.kindId, anciens(f), ctxOf(f))
      const refused = await updateTemplate(
        f.db,
        f.kindId,
        { attendanceKind: attendanceKind as never, name: 'Renommé' },
        f.congregationId,
        f.actorId,
      ).then(
        () => null,
        (error: { field?: string }) => error.field,
      )
      const kind = await f.db.eventTemplate.findFirst({ where: { id: f.kindId, congregationId: f.congregationId } })
      return { refused, name: kind?.name, counted: kind?.attendanceKind }
    })
    expect(outcome).toEqual({ refused: 'attendanceKind', name: 'Field service', counted: 'none' })
  })

  it.each([
    ['« Comptée à part »', { attendanceKind: 'separate' }],
    ['its name alone', { name: 'Renommé' }],
  ])('changing such a kind’s %s goes through', async (_label, data) => {
    const updated = await inAudienceCongregation(async f => {
      await setKindAudience(f.db, f.kindId, anciens(f), ctxOf(f))
      return updateTemplate(f.db, f.kindId, data as never, f.congregationId, f.actorId)
    })
    expect(updated).not.toBeNull()
  })
})
