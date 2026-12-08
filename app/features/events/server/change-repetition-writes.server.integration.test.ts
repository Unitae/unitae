import { afterAll, describe, expect, it } from 'vitest'
import { FOR_EVERYONE } from '~/features/events/model/audience'
import { inCongregation, stoppable, stoppableDb } from '~/tests/fixtures/stoppable-repetition'

// What a change from a date writes, on its own: the repetition in place or replaced by another from its day, and the
// events that stay. Under the runtime role, rolled back.

const testDb = stoppableDb()
afterAll(async () => {
  await testDb.$disconnect()
})

const { writeEvents, writeRule } = await import('./change-repetition-writes.server')

const terms = { name: null, format: null, fieldValues: {}, assignees: {} }

describe('writeRule', () => {
  it('changes the repetition in place when the change starts on its first day or before', async () => {
    await inCongregation(testDb, async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId, { validFrom: '2026-11-04' })
      const rule = { id: f.rule, eventKindId: f.kind, weekDay: 3, validFrom: '2026-11-04', validUntil: null }
      const id = await writeRule(
        tx,
        { ...rule, generatedUntil: null },
        { ...terms, weekDay: 4, startTime: '10:00', endTime: '11:30' },
        FOR_EVERYONE,
        { from: '2026-11-04', inPlace: true, congregationId },
      )
      expect(id).toBe(f.rule)
      const stored = await tx.recurrenceRule.findFirstOrThrow({ where: { id: f.rule } })
      expect({ weekDay: stored.weekDay, startTime: stored.startTime, endTime: stored.endTime }).toEqual({
        weekDay: 4,
        startTime: '10:00',
        endTime: '11:30',
      })
    })
  })

  it('ends the repetition the day before and starts another from the change day, until the same end', async () => {
    await inCongregation(testDb, async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId, { validFrom: '2026-11-04', validUntil: '2027-03-31' })
      const rule = { id: f.rule, eventKindId: f.kind, weekDay: 3, validFrom: '2026-11-04', validUntil: '2027-03-31' }
      const id = await writeRule(
        tx,
        { ...rule, generatedUntil: '2026-12-02' },
        { ...terms, weekDay: 4, startTime: '10:00', endTime: '11:30' },
        FOR_EVERYONE,
        { from: '2026-12-07', inPlace: false, congregationId },
      )
      expect(id).not.toBe(f.rule)
      const before = await tx.recurrenceRule.findFirstOrThrow({ where: { id: f.rule } })
      expect(before.validUntil).toBe('2026-12-06')
      const after = await tx.recurrenceRule.findFirstOrThrow({ where: { id } })
      expect({ validFrom: after.validFrom, validUntil: after.validUntil, weekDay: after.weekDay }).toEqual({
        validFrom: '2026-12-07',
        validUntil: '2027-03-31',
        weekDay: 4,
      })
    })
  })
})

describe('writeEvents', () => {
  it('deletes the events dropped, and gives the ones that follow the repetition in force', async () => {
    await inCongregation(testDb, async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const kept = await f.event('2026-12-09')
      const gone = await f.event('2026-12-16')
      const dates = { startDate: new Date('2026-12-09T08:30:00Z'), endDate: new Date('2026-12-09T10:00:00Z') }
      await writeEvents(
        tx,
        [
          { id: kept.id, outcome: 'follows', moves: true, link: 'next', day: '2026-12-09', allDay: false, ...dates },
          { id: gone.id, outcome: 'dropped', moves: false, link: 'none', day: '2026-12-16', allDay: false, ...dates },
        ],
        { ruleId: f.rule, renamed: new Set(), name: 'Prédication', formatted: new Set(), format: null, congregationId },
      )
      expect(await tx.event.findFirst({ where: { id: gone.id } })).toBeNull()
      const moved = await tx.event.findFirstOrThrow({ where: { id: kept.id } })
      expect({ rule: moved.recurrenceRuleId, day: moved.occurrenceDay }).toEqual({
        rule: f.rule,
        day: '2026-12-09',
      })
    })
  })
})
