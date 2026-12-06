import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import { isUntouched } from '~/features/events/model/untouched-event'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'
import { UNTOUCHED_EVENT } from './untouched-event-filter'

// UNTOUCHED_EVENT decides which events the system may move or delete with their kind (spec §5.1a): created by the job,
// with no attendance, not changed on its own, and nothing it holds changed by a person — the database keeps that mark
// (contentChangedAt). It replaces EMPTY_MEETING, « holding no item », which a meeting prepared then emptied, or one
// changed on its own or answered, passed. A duty is something in it (plan T12): a meeting holding only its duties is
// never untouched. isUntouched, the same test on rows already read, must agree. Under the runtime role, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('UNTOUCHED_EVENT', () => {
  it('takes an event the job created that nobody changed, and none other; its negation takes the others', async () => {
    let untouched: string[] | undefined
    let touched: string[] | undefined
    let inMemory: string[] | undefined
    try {
      await testDb.$transaction(async tx => {
        const stamp = `untouched-filter-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const kind = await tx.eventTemplate.create({ data: { name: 'Type', key: stamp, congregationId } })
        const meeting = async (name: string, data: { origin?: string; changedOnce?: boolean } = {}) =>
          tx.event.create({
            data: {
              name,
              origin: EventOrigin.Job,
              startDate: new Date('2027-06-03T18:00:00Z'),
              endDate: new Date('2027-06-03T19:45:00Z'),
              templateId: kind.id,
              congregationId,
              ...data,
            },
          })
        await meeting('Vide')
        // As before: a schedule without items is no change of its own when the system gave it.
        const withEmptySchedule = await meeting('Avec un planning vide')
        await tx.$executeRawUnsafe(`SET LOCAL app.system_content = 'on'`)
        await tx.schedule.create({
          data: { eventId: withEmptySchedule.id, kind: 'duty', key: 'duties', congregationId },
        })
        await tx.$executeRawUnsafe(`SET LOCAL app.system_content = ''`)

        const fixtureEvent = (name: string) => ({
          name,
          origin: EventOrigin.Job,
          startDate: new Date('2027-06-03T18:00:00Z'),
          endDate: new Date('2027-06-03T19:45:00Z'),
          templateId: kind.id,
        })
        await writeFixtureEvent(tx, congregationId, fixtureEvent('Avec un service'), {
          schedules: [{ kind: 'duty' }],
          items: [{ name: 'Sono', kind: 'duty' }],
        })
        await writeFixtureEvent(tx, congregationId, fixtureEvent('Avec une partie'), {
          schedules: [{ kind: 'programme' }],
          items: [{ name: 'Discours', kind: 'programme' }],
        })
        // Prepared, then emptied: it holds no item, yet a person changed it.
        const emptied = await meeting('Préparée puis vidée')
        const emptiedSchedule = await tx.schedule.create({
          data: { eventId: emptied.id, kind: 'programme', key: 'programme', congregationId },
        })
        const part = await tx.item.create({
          data: { name: 'Discours', eventId: emptied.id, scheduleId: emptiedSchedule.id, congregationId },
        })
        await tx.item.delete({ where: { id: part.id } })
        const answered = await meeting('Avec une réponse')
        const field = await tx.eventKindField.create({
          data: { eventKindId: kind.id, name: 'Lieu', type: 'text', congregationId },
        })
        await tx.eventFieldValue.create({
          data: { eventId: answered.id, fieldId: field.id, value: 'B', congregationId },
        })
        await meeting('Changée à part', { changedOnce: true })
        await meeting('Faite à la main', { origin: EventOrigin.Manual })
        const counted = await meeting('Avec l’assistance')
        await tx.attendance.create({ data: { eventId: counted.id, congregationId } })

        untouched = (
          await tx.event.findMany({
            where: { congregationId, ...UNTOUCHED_EVENT },
            select: { name: true },
            orderBy: { name: 'asc' },
          })
        ).map(event => event.name)
        // Deleting a kind, its « in use » count and the days a move finds taken read the negation.
        touched = (
          await tx.event.findMany({
            where: { congregationId, NOT: UNTOUCHED_EVENT },
            select: { name: true },
            orderBy: { name: 'asc' },
          })
        ).map(event => event.name)
        // The same test on rows already read (isUntouched) must take the same events: their values are tied here.
        inMemory = (
          await tx.event.findMany({
            where: { congregationId },
            select: {
              name: true,
              origin: true,
              attendance: { select: { id: true } },
              changedOnce: true,
              contentChangedAt: true,
            },
            orderBy: { name: 'asc' },
          })
        )
          .filter(isUntouched)
          .map(event => event.name)
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }

    expect(untouched).toEqual(['Avec un planning vide', 'Vide'])
    expect(inMemory).toEqual(untouched)
    expect(touched).toEqual([
      'Avec l’assistance',
      'Avec un service',
      'Avec une partie',
      'Avec une réponse',
      'Changée à part',
      'Faite à la main',
      'Préparée puis vidée',
    ])
  })
})
