import { afterAll, describe, expect, it } from 'vitest'
import {
  inCongregation as inOwnCongregation,
  NOW,
  PARIS,
  stoppable,
  stoppableDb,
  type Tx,
} from '~/tests/fixtures/stoppable-repetition'

// What « Supprimer… » says of an event kind (D67, D79): how many of its events go, to come and past, and who is told; the
// deletion itself is delete-template.server.integration.test.ts. Under the runtime role, rolled back.

const testDb = stoppableDb()
const { kindDeletion } = await import('./kind-deletion.queries')

afterAll(async () => {
  await testDb.$disconnect()
})

const inCongregation = <T>(fn: (tx: Tx, congregationId: number) => Promise<T>) => inOwnCongregation(testDb, fn)
const read = (tx: Tx, kind: number, congregationId: number) =>
  kindDeletion(tx, kind, { congregationId, timeZone: PARIS, now: NOW })

describe('kindDeletion', () => {
  it('counts each person told once, with an account, whatever they are told', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const silent = await tx.member.create({ data: { firstname: 'A', lastname: 'SANS COMPTE', congregationId } })
      await f.event('2026-12-09')
      await f.event('2026-12-16', { assignee: f.julien.member })
      await f.event('2026-12-23', { assignee: f.julien.member })
      await f.event('2026-12-30', { assignee: silent.id })
      return read(tx, f.kind, congregationId)
    })
    expect(o).toMatchObject({ coming: 4, prepared: 0, told: 2 })
  })

  it('leaves out a template another kind uses, an ended repetition, and another kind’s events', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId, { validUntil: '2026-11-29' })
      const other = await tx.eventTemplate.create({ data: { name: 'Autre', key: 'autre', congregationId } })
      await tx.eventKindScheduleTemplate.create({
        data: { eventKindId: other.id, scheduleTemplateId: f.template, order: 0, congregationId },
      })
      await tx.event.create({
        data: { name: 'Autre', templateId: other.id, startDate: NOW, endDate: NOW, congregationId },
      })
      return read(tx, f.kind, congregationId)
    })
    expect(o).toEqual({ counted: 0, coming: 0, prepared: 0, past: 0, repetitions: 0, scheduleTemplates: 0, told: 0 })
  })

  // As « Évènements récurrents » lists them: a change to come is its repetition's.
  it('counts a repetition and its change to come once', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId, { validUntil: '2026-12-31' })
      for (const [weekDay, validFrom] of [
        [4, '2027-01-01'],
        [6, '2027-02-06'],
      ] as const) {
        await tx.recurrenceRule.create({
          data: { eventKindId: f.kind, weekDay, startTime: '09:30', endTime: '11:00', validFrom, congregationId },
        })
      }
      return read(tx, f.kind, congregationId)
    })
    expect(o?.repetitions).toBe(2)
  })

  it('gives nothing of another congregation’s kind', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      return read(tx, f.kind, congregationId + 1_000_000)
    })
    expect(o).toBeNull()
  })
})
