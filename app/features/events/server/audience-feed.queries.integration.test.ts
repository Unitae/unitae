import { afterAll, describe, expect, it } from 'vitest'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'
import { disconnectAudiences, inAudienceCongregation } from './audience.test-fixture'
import { writeAudience } from './event-audience.server'
import { getPersonalAssignments } from './personal-assignments.server'

// The calendar feed holds the events one is in the audience of, beside one's assignments (spec D81): a private event
// of one's group, of a role one holds, or naming one, once members may see it, with the answers shown on documents.
// Never one for everyone, nor one of others; a draft one of the reader's group is listed too (D64). Rolled back.

afterAll(disconnectAudiences)

const SINCE = new Date('2026-12-01T00:00:00Z')

describe('getPersonalAssignments, the events one is in the audience of', () => {
  it('holds a private event of one’s group, of a role one holds, or naming one, with its shown answers', async () => {
    const outcome = await inAudienceCongregation(async f => {
      // B leads Sud, holds the first role and has an account.
      const account = await f.db.userAccount.create({
        data: {
          email: `b-${f.congregationId}@test.com`,
          password: 'x',
          memberId: f.members[1],
          congregationId: f.congregationId,
        },
      })
      await f.db.memberRoleAssignment.create({
        data: { memberId: f.members[1], roleId: f.roles[0], congregationId: f.congregationId },
      })
      const field = await f.db.eventKindField.create({
        data: { eventKindId: f.kindId, name: 'Lieu', type: 'text', order: 1, congregationId: f.congregationId },
      })
      const hidden = await f.db.eventKindField.create({
        data: {
          eventKindId: f.kindId,
          name: 'Clés',
          type: 'text',
          order: 2,
          showOnDocuments: false,
          congregationId: f.congregationId,
        },
      })
      // An event has no status: a published programme says it is released, a draft one carries a draft programme.
      const event = async (day: string, released = true) =>
        (
          await writeFixtureEvent(
            f.db,
            f.congregationId,
            {
              name: `Prédication ${day}`,
              startDate: new Date(`${day}T08:30:00Z`),
              endDate: new Date(`${day}T10:00:00Z`),
              templateId: f.kindId,
            },
            { schedules: [{ kind: 'programme', status: released ? 'published' : 'draft' }] },
          )
        ).eventId
      const [ofGroup, ofRole, naming, ofOthers, forEveryone, draft] = [
        await event('2027-01-04'),
        await event('2027-01-05'),
        await event('2027-01-06'),
        await event('2027-01-07'),
        await event('2027-01-08'),
        await event('2027-01-09', false),
      ]
      const restrict = (eventId: number, lists: Parameters<typeof f.some>[0]) =>
        writeAudience(f.db, { eventId }, f.some(lists), f.congregationId)
      await restrict(ofGroup, { groups: [f.groups[1]] })
      await restrict(ofRole, { roles: [f.roles[0]] })
      await restrict(naming, { members: [f.members[1]] })
      await restrict(ofOthers, { groups: [f.groups[0]], roles: [f.roles[1]], members: [f.members[2]] })
      await restrict(draft, { groups: [f.groups[1]] })
      await f.db.eventFieldValue.createMany({
        data: [
          { eventId: ofGroup, fieldId: field.id, value: 'Chez les MARTIN', congregationId: f.congregationId },
          { eventId: ofGroup, fieldId: hidden.id, value: 'Chez Paul', congregationId: f.congregationId },
        ],
      })
      const items = await getPersonalAssignments(f.db, account.id, f.congregationId, SINCE)
      return { items, ids: { ofGroup, ofRole, naming, ofOthers, forEveryone, draft } }
    })
    const { items, ids } = outcome
    const held = items.filter(item => item.kind === 'audience-event')
    expect(held.map(item => item.uid)).toEqual(
      [ids.ofGroup, ids.ofRole, ids.naming, ids.draft].map(id => `audience-event-${id}`),
    )
    expect(held[0]).toMatchObject({
      summary: 'Prédication 2027-01-04',
      description: 'Lieu : Chez les MARTIN',
      start: new Date('2027-01-04T08:30:00Z'),
      end: new Date('2027-01-04T10:00:00Z'),
      allDay: false,
    })
  })

  it('writes answers as the board does, its kind’s only, gives whole days their days, and nothing to who has left', async () => {
    const outcome = await inAudienceCongregation(async f => {
      const cid = f.congregationId
      const account = await f.db.userAccount.create({
        data: { email: `n-${cid}@test.com`, password: 'x', memberId: f.members[2], congregationId: cid },
      })
      const field = (eventKindId: number, name: string, type: string, order: number) =>
        f.db.eventKindField.create({ data: { eventKindId, name, type, order, congregationId: cid } })
      const other = await f.db.eventTemplate.create({
        data: { name: 'Autre', key: `autre-${cid}`, congregationId: cid },
      })
      const [chez, jusquau, consignes, ailleurs] = [
        await field(f.kindId, 'Chez', 'person', 1),
        await field(f.kindId, 'Jusqu’au', 'date', 2),
        await field(f.kindId, 'Consignes', 'longText', 3),
        await field(other.id, 'Ailleurs', 'text', 1),
      ]
      const event = await f.db.event.create({
        data: {
          name: 'Nettoyage',
          startDate: new Date('2027-01-04T00:00:00+01:00'),
          endDate: new Date('2027-01-10T23:59:00+01:00'),
          allDay: true,
          templateId: f.kindId,
          congregationId: cid,
        },
      })
      await writeAudience(f.db, { eventId: event.id }, f.some({ members: [f.members[2]] }), cid)
      await f.db.member.update({ where: { id: f.members[0] }, data: { anonymizedAt: new Date('2026-06-01') } })
      await f.db.eventFieldValue.createMany({
        data: [
          { eventId: event.id, fieldId: chez.id, value: '', memberId: f.members[0], congregationId: cid },
          { eventId: event.id, fieldId: jusquau.id, value: '2027-01-10', congregationId: cid },
          { eventId: event.id, fieldId: consignes.id, value: 'Vitres\nEntrée', congregationId: cid },
          { eventId: event.id, fieldId: ailleurs.id, value: 'Annexe', congregationId: cid },
        ],
      })
      // Its own last change long ago: the entry is dated by its answers.
      const old = new Date('2026-01-01T00:00:00Z')
      await f.db.event.update({ where: { id: event.id }, data: { updatedAt: old } })
      const answered = (await f.db.eventFieldValue.findFirstOrThrow({ where: { fieldId: consignes.id } })).updatedAt
      const held = await getPersonalAssignments(f.db, account.id, cid, SINCE)
      await f.db.member.update({ where: { id: f.members[2] }, data: { leftAt: new Date('2026-12-02') } })
      const afterLeaving = await getPersonalAssignments(f.db, account.id, cid, SINCE)
      return { held: held.filter(item => item.kind === 'audience-event'), afterLeaving, answered }
    })
    expect(outcome.held).toHaveLength(1)
    expect(outcome.held[0]?.updatedAt).toEqual(outcome.answered)
    expect(outcome.held[0]).toMatchObject({
      allDay: true,
      start: new Date('2027-01-04T00:00:00Z'),
      end: new Date('2027-01-11T00:00:00Z'),
    })
    expect(outcome.held[0]?.description.split('\n')).toEqual([
      'Chez : Utilisateur anonymisé',
      'Jusqu’au : dimanche 10 janvier 2027',
      'Consignes : Vitres / Entrée',
    ])
    expect(outcome.afterLeaving.filter(item => item.kind === 'audience-event')).toEqual([])
  })

  it('holds nothing for an account without a record or a role', async () => {
    const items = await inAudienceCongregation(async f => {
      await writeAudience(f.db, { eventId: f.eventId }, f.some({ groups: [f.groups[0]] }), f.congregationId)
      return getPersonalAssignments(f.db, f.actorId, f.congregationId, SINCE)
    })
    expect(items.filter(item => item.kind === 'audience-event')).toEqual([])
  })
})
