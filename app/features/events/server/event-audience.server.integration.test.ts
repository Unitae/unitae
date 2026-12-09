import { afterAll, describe, expect, it } from 'vitest'
import { type Audience, FOR_EVERYONE } from '~/features/events/model/audience'
import { type AudienceFixture, disconnectAudiences, inAudienceCongregation } from './audience.test-fixture'
import { type AudienceHolder, audienceOf, setEventAudience, setKindAudience } from './event-audience.server'

// Setting who an event or a kind's new events are for. Rolled back.

afterAll(disconnectAudiences)

const ctxOf = ({ congregationId, actorId }: AudienceFixture) => ({ congregationId, actorId })

const readBack = (f: AudienceFixture, holder: AudienceHolder = { eventId: f.eventId }) =>
  audienceOf(f.db, holder, f.congregationId)

describe('an event’s audience', () => {
  it('is its groups, roles and people, then everyone again', async () => {
    const read = await inAudienceCongregation(async f => {
      const asked = f.some({ groups: [f.groups[0]], roles: [f.roles[1]], members: [f.members[2]] })
      const set = await setEventAudience(f.db, f.eventId, asked, ctxOf(f))
      const held = await readBack(f)
      const opened = await setEventAudience(f.db, f.eventId, FOR_EVERYONE, ctxOf(f))
      return { set, held, asked, opened, after: await readBack(f) }
    })
    expect(read.set).toEqual({ changed: true })
    expect(read.held).toEqual(read.asked)
    expect(read.opened).toEqual({ changed: true })
    expect(read.after).toEqual(FOR_EVERYONE)
  })

  it('writes only what changes: the rows kept are the same ones', async () => {
    const ids = await inAudienceCongregation(async f => {
      const rows = async () =>
        (
          await f.db.eventAudience.findMany({
            where: { eventId: f.eventId, congregationId: f.congregationId },
            orderBy: { id: 'asc' },
          })
        ).map(row => ({ id: row.id, groupId: row.groupId }))
      await setEventAudience(f.db, f.eventId, f.some({ groups: [f.groups[0]] }), ctxOf(f))
      const first = await rows()
      await setEventAudience(f.db, f.eventId, f.some({ groups: [...f.groups] }), ctxOf(f))
      return { first, second: await rows() }
    })
    expect(ids.second).toHaveLength(2)
    expect(ids.second[0]).toEqual(ids.first[0])
  })

  it('that stays as it is writes nothing: an untouched event stays untouched', async () => {
    const outcome = await inAudienceCongregation(async f => {
      const set = await setEventAudience(f.db, f.eventId, { ...FOR_EVERYONE, groups: [f.groups[0]] }, ctxOf(f))
      return { set, touched: await f.touched(f.eventId) }
    })
    expect(outcome).toEqual({ set: { changed: false }, touched: false })
  })

  it('a person changes marks the event', async () => {
    const touched = await inAudienceCongregation(async f => {
      await setEventAudience(f.db, f.eventId, f.some({ groups: [f.groups[0]] }), ctxOf(f))
      return f.touched(f.eventId)
    })
    expect(touched).toBe(true)
  })

  const REFUSED: [string, (f: AudienceFixture) => Promise<Audience> | Audience, string][] = [
    ['naming nobody', f => f.some({}), 'empty'],
    ['a group of another congregation', f => f.some({ groups: [f.foreign.groupId] }), 'unknown'],
    ['a role of another congregation', f => f.some({ roles: [f.foreign.roleId] }), 'unknown'],
    ['a person of another congregation', f => f.some({ members: [f.foreign.memberId] }), 'unknown'],
    [
      'a person who left',
      async f => {
        await f.db.member.update({
          where: { id_congregationId: { id: f.members[2], congregationId: f.congregationId } },
          data: { leftAt: new Date('2026-06-01') },
        })
        return f.some({ groups: [f.groups[0]], members: [f.members[2]] })
      },
      'unknown',
    ],
  ]
  it.each(REFUSED)('refuses %s, writing nothing', async (_label, asked, reason) => {
    const outcome = await inAudienceCongregation(async f => {
      const audience = await asked(f)
      return { set: await setEventAudience(f.db, f.eventId, audience, ctxOf(f)), held: await readBack(f) }
    })
    expect(outcome).toEqual({ set: { refused: reason }, held: FOR_EVERYONE })
  })

  it('all gone stays as it is when saved again, and keeps a person who left meanwhile', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await setEventAudience(f.db, f.eventId, f.some({ groups: [f.groups[1]] }), ctxOf(f))
      await f.db.publisherGroup.deleteMany({ where: { id: f.groups[1], congregationId: f.congregationId } })
      const gone = await setEventAudience(f.db, f.eventId, f.some({}), ctxOf(f))

      await setEventAudience(f.db, f.eventId, f.some({ members: [f.members[2]] }), ctxOf(f))
      await f.db.member.update({
        where: { id_congregationId: { id: f.members[2], congregationId: f.congregationId } },
        data: { leftAt: new Date('2026-06-01') },
      })
      const added = await setEventAudience(
        f.db,
        f.eventId,
        f.some({ groups: [f.groups[0]], members: [f.members[2]] }),
        ctxOf(f),
      )
      return { gone, added }
    })
    expect(outcome).toEqual({ gone: { changed: false }, added: { changed: true } })
  })

  // Its counts feed the averages and the S-88.
  it.each(['midweek', 'weekend'])('is refused on a %s kind, going back to everyone never', async attendanceKind => {
    const outcome = await inAudienceCongregation(async f => {
      await f.db.eventTemplate.updateMany({
        where: { id: f.kindId, congregationId: f.congregationId },
        data: { attendanceKind },
      })
      const refused = await setEventAudience(f.db, f.eventId, f.some({ groups: [f.groups[0]] }), ctxOf(f))
      // As a restore may leave one.
      await f.db.event.updateMany({
        where: { id: f.eventId, congregationId: f.congregationId },
        data: { restricted: true },
      })
      return {
        refused,
        opened: await setEventAudience(f.db, f.eventId, FOR_EVERYONE, ctxOf(f)),
        held: await readBack(f),
      }
    })
    expect(outcome).toEqual({ refused: { refused: 'counted' }, opened: { changed: true }, held: FOR_EVERYONE })
  })

  it('is taken on a kind counted apart, and on an event with no kind', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await f.db.eventTemplate.updateMany({
        where: { id: f.kindId, congregationId: f.congregationId },
        data: { attendanceKind: 'separate' },
      })
      const apart = await setEventAudience(f.db, f.eventId, f.some({ groups: [f.groups[0]] }), ctxOf(f))
      await f.db.event.updateMany({
        where: { id: f.eventId, congregationId: f.congregationId },
        data: { templateId: null },
      })
      const kindless = await setEventAudience(f.db, f.eventId, f.some({ roles: [f.roles[0]] }), ctxOf(f))
      return { apart, kindless }
    })
    expect(outcome).toEqual({ apart: { changed: true }, kindless: { changed: true } })
  })

  it('is nothing for an event of another congregation', async () => {
    const outcome = await inAudienceCongregation(f => setEventAudience(f.db, 999_999_999, FOR_EVERYONE, ctxOf(f)))
    expect(outcome).toBeNull()
  })
})

describe('a kind’s default', () => {
  it('is set, then cleared, leaving its events and repetitions as they are', async () => {
    const read = await inAudienceCongregation(async f => {
      const asked = f.some({ roles: [f.roles[0]] })
      const set = await setKindAudience(f.db, f.kindId, asked, ctxOf(f))
      const held = await readBack(f, { eventKindId: f.kindId })
      const others = [await readBack(f), await readBack(f, { recurrenceRuleId: f.ruleId })]
      await setKindAudience(f.db, f.kindId, FOR_EVERYONE, ctxOf(f))
      return { set, held, asked, others, after: await readBack(f, { eventKindId: f.kindId }) }
    })
    expect(read.set).toEqual({ changed: true })
    expect(read.held).toEqual(read.asked)
    expect(read.others).toEqual([FOR_EVERYONE, FOR_EVERYONE])
    expect(read.after).toEqual(FOR_EVERYONE)
  })

  it.each(['midweek', 'weekend'])('is refused on a %s kind', async attendanceKind => {
    const set = await inAudienceCongregation(async f => {
      await f.db.eventTemplate.updateMany({
        where: { id: f.kindId, congregationId: f.congregationId },
        data: { attendanceKind },
      })
      return setKindAudience(f.db, f.kindId, f.some({ roles: [f.roles[0]] }), ctxOf(f))
    })
    expect(set).toEqual({ refused: 'counted' })
  })
})
