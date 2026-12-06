import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { parseWeekConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { weekAgendaDocument } from '~/features/display-board/server/week-agenda-document.server'
import { deleteEvent, extendRecurringEvents, NO_ACCOUNT } from '~/features/events/index.server'

// The « Agenda hebdomadaire » against the real repetition job and the app's own event deletion: a deleted occurrence is
// « no meeting » because the job made it and a person removed it, not because a test set the job's mark by hand.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const TZ = 'Pacific/Noumea'
// Saturday 5 December 2026, 09:00 in Nouméa.
const NOW = new Date('2026-12-04T22:00:00Z')

const ts = Date.now()
let congregationId: number
let kindId: number
let actorId: number

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Week agenda job ${ts}`, slug: `week-agenda-job-${ts}`, active: true, timezone: TZ },
  })
  congregationId = cong.id
  await withScope(congregationId, async tx => {
    const actor = await tx.userAccount.create({
      data: { email: `week-job-${ts}@test.local`, password: 'x', congregationId, firstname: 'Test', lastname: 'Actor' },
    })
    actorId = actor.id
    const kind = await tx.eventTemplate.create({
      data: { name: 'Réunion pour la prédication', key: `job-week-${ts}`, congregationId },
    })
    kindId = kind.id
    // Created as the app creates a repetition: nothing of it made before its first day.
    await tx.recurrenceRule.create({
      data: {
        eventKindId: kindId,
        weekDay: 2,
        startTime: '09:30',
        endTime: '11:00',
        validFrom: '2026-12-01',
        generatedUntil: '2026-11-30',
        congregationId,
      },
    })
  })
})

afterAll(async () => {
  await testDb.$disconnect()
})

describe('the weekly agenda after the real job', () => {
  it('lists a generated meeting the person deleted as « no meeting », and only that one', async () => {
    await withScope(congregationId, async tx => {
      await extendRecurringEvents(tx, { congregationId, timeZone: TZ, now: NOW })
      const generated = await tx.event.findFirst({
        where: { congregationId, templateId: kindId, occurrenceDay: '2026-12-15' },
        select: { id: true },
      })
      expect(generated).not.toBeNull()
      expect(await deleteEvent(tx, generated?.id ?? 0, congregationId, actorId)).toEqual({ kept: false })
    })

    const document = await withScope(congregationId, tx =>
      weekAgendaDocument(
        tx,
        congregationId,
        parseWeekConfig({ kind: kindId, horizon: 8, text: '' }) as NonNullable<ReturnType<typeof parseWeekConfig>>,
        NOW,
        NO_ACCOUNT,
        { screen: false, groupId: null },
      ),
    )
    const changes = document?.plan.changes ?? []
    expect(changes).toContainEqual({ kind: 'none', day: '2026-12-15', group: null })
    // The other Tuesdays the job made are still there: none of them is listed.
    const others = changes.filter(change => change.kind === 'none' && change.day !== '2026-12-15')
    expect(others).toEqual([])
  })
})
