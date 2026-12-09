import { afterAll, describe, expect, it } from 'vitest'
import { type AudienceFixture, disconnectAudiences, inAudienceCongregation } from './audience.test-fixture'
import { kindHasPrivate } from './event-audience.queries'
import { setEventAudience, setKindAudience } from './event-audience.server'

afterAll(disconnectAudiences)

const ctxOf = ({ congregationId, actorId }: AudienceFixture) => ({ congregationId, actorId })

// Counting it for the averages is refused while something of it is private.
describe('whether a kind holds something private', () => {
  const NOW = new Date('2027-01-01T12:00:00Z')
  const CASES: [string, boolean, (f: AudienceFixture) => Promise<unknown>][] = [
    ['nothing', false, () => Promise.resolve()],
    ['its default', true, f => setKindAudience(f.db, f.kindId, f.some({ roles: [f.roles[0]] }), ctxOf(f))],
    ['an event to come', true, f => setEventAudience(f.db, f.eventId, f.some({ groups: [f.groups[0]] }), ctxOf(f))],
    [
      'an event gone by',
      false,
      async f => {
        await setEventAudience(f.db, f.eventId, f.some({ groups: [f.groups[0]] }), ctxOf(f))
        await f.db.event.updateMany({
          where: { id: f.eventId, congregationId: f.congregationId },
          data: { startDate: new Date('2026-12-01T08:30:00Z'), endDate: new Date('2026-12-01T10:00:00Z') },
        })
      },
    ],
    [
      'an event gone by with counts',
      true,
      async f => {
        await setEventAudience(f.db, f.eventId, f.some({ groups: [f.groups[0]] }), ctxOf(f))
        await f.db.event.updateMany({
          where: { id: f.eventId, congregationId: f.congregationId },
          data: { startDate: new Date('2026-12-01T08:30:00Z'), endDate: new Date('2026-12-01T10:00:00Z') },
        })
        await f.db.attendance.create({
          data: { eventId: f.eventId, inPerson: 12, congregationId: f.congregationId } as never,
        })
      },
    ],
    [
      'a repetition in force',
      true,
      f =>
        f.db.recurrenceRule.updateMany({
          where: { id: f.ruleId, congregationId: f.congregationId },
          data: { restricted: true },
        }),
    ],
    [
      'a repetition that ended',
      false,
      f =>
        f.db.recurrenceRule.updateMany({
          where: { id: f.ruleId, congregationId: f.congregationId },
          data: { restricted: true, validFrom: '2026-01-01', validUntil: '2026-12-01' },
        }),
    ],
    [
      'an event private by its rows alone',
      true,
      f =>
        f.db.eventAudience.create({
          data: { eventId: f.eventId, groupId: f.groups[0], congregationId: f.congregationId },
        }),
    ],
  ]
  it.each(CASES)('%s: %s', async (_label, expected, prepare) => {
    const held = await inAudienceCongregation(async f => {
      await prepare(f)
      return kindHasPrivate(f.db, f.kindId, { congregationId: f.congregationId, now: NOW, timeZone: 'Europe/Paris' })
    })
    expect(held).toBe(expected)
  })
})
