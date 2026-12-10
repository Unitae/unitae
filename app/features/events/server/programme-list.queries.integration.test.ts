import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// The list's counts by schedule (user, 2026-11-27: a reader is not counted what they cannot see): each schedule of a
// meeting with its status and its own slots, so the page adds up only those the reader sees. In a congregation of its
// own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { groupAudiences, listKindChoices, repeatedEventIds, scheduleSlotCounts } = await import(
  './programme-list.queries'
)

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

// Rooms count as the list's own counts do (counts-in-rooms.integration.test.ts).
it('counts each schedule’s own slots, with its status', async () => {
  let read: unknown
  try {
    await testDb.$transaction(async tx => {
      const stamp = `list-counts-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const paul = (await tx.member.create({ data: { firstname: 'Paul', lastname: 'L', congregationId } })).id
      const day = new Date('2027-03-04T18:00:00Z')
      const eventId = (
        await tx.event.create({
          data: { name: 'Réunion', startDate: day, endDate: day, congregationId },
        })
      ).id
      const schedule = (kind: string, order: number, status: string, name: string) =>
        tx.schedule.create({ data: { eventId, kind, order, status, name, congregationId } }).then(row => row.id)
      const programme = await schedule('programme', 0, 'published', 'Programme')
      const visio = await schedule('duty', 1, 'published', 'Visio')
      const cleaning = await schedule('duty', 2, 'draft', 'Nettoyage')
      const item = (scheduleId: number, assigneeId: number | null, hasConflict = false) =>
        tx.item.create({ data: { eventId, scheduleId, assigneeId, hasConflict, congregationId } }).then(row => row.id)
      await item(programme, paul)
      await item(visio, paul)
      await item(cleaning, paul, true)
      await item(cleaning, null)
      const counts = await scheduleSlotCounts(tx as unknown as TransactionClient, [eventId], congregationId)
      read = (counts.get(eventId) ?? []).map(({ id, ...rest }) => ({
        which: id === programme ? 'programme' : id === visio ? 'visio' : 'cleaning',
        ...rest,
      }))
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  expect(read).toEqual([
    {
      which: 'programme',
      name: 'Programme',
      kind: 'programme',
      status: 'published',
      slots: { total: 1, filled: 1, flagged: 0 },
      holder: { person: { firstname: 'Paul', lastname: 'L' } },
      workbookFilledAt: null,
    },
    {
      which: 'visio',
      name: 'Visio',
      kind: 'duty',
      status: 'published',
      slots: { total: 1, filled: 1, flagged: 0 },
      holder: { person: { firstname: 'Paul', lastname: 'L' } },
      workbookFilledAt: null,
    },
    {
      which: 'cleaning',
      name: 'Nettoyage',
      kind: 'duty',
      status: 'draft',
      slots: { total: 2, filled: 1, flagged: 1 },
      holder: { person: { firstname: 'Paul', lastname: 'L' } },
      workbookFilledAt: null,
    },
  ])
})

// The chip of a schedule with one slot names who holds it (TourB-Liste): a group, a text, or nobody yet.
it('names the holder of each schedule’s first slot: a group, a text, or nobody', async () => {
  let read: unknown
  try {
    await testDb.$transaction(async tx => {
      const stamp = `list-holders-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const leader = (await tx.member.create({ data: { firstname: 'Rémi', lastname: 'R', congregationId } })).id
      const group = (
        await tx.publisherGroup.create({ data: { name: 'Sud', adress: '', responsibleId: leader, congregationId } })
      ).id
      const day = new Date('2027-03-08T00:00:00Z')
      const eventId = (
        await tx.event.create({ data: { name: 'Nettoyage', startDate: day, endDate: day, congregationId } })
      ).id
      const holders = [{ assigneeGroupId: group }, { assigneeText: 'Assemblée de Blois' }, {}]
      const names = ['Groupe', 'Texte', 'Personne']
      for (const [order, holder] of holders.entries()) {
        const scheduleId = (
          await tx.schedule.create({
            data: { eventId, kind: 'duty', order, status: 'draft', name: names[order], congregationId },
          })
        ).id
        await tx.item.create({ data: { eventId, scheduleId, ...holder, congregationId } })
      }
      const counts = await scheduleSlotCounts(tx as unknown as TransactionClient, [eventId], congregationId)
      read = (counts.get(eventId) ?? []).map(schedule => [schedule.name, schedule.holder])
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  expect(read).toEqual([
    ['Groupe', { group: 'Sud' }],
    ['Texte', { text: 'Assemblée de Blois' }],
    ['Personne', null],
  ])
})

// A programme part's people live on its room rows since the rooms contract: the item's own columns stay empty.
it('names a one-part programme’s holder from its room: a person, or an external speaker', async () => {
  let read: unknown
  try {
    await testDb.$transaction(async tx => {
      const stamp = `list-room-holders-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const paul = (await tx.member.create({ data: { firstname: 'Paul', lastname: 'L', congregationId } })).id
      const speaker = (await tx.externalSpeaker.create({ data: { name: 'Jean Martin', congregationId } })).id
      const day = new Date('2027-03-28T18:00:00Z')
      const people = [{ assigneeId: paul }, { externalSpeakerId: speaker }]
      const names = ['Discours', 'Discours invité']
      const eventIds: number[] = []
      for (const [order, person] of people.entries()) {
        const eventId = (
          await tx.event.create({ data: { name: names[order], startDate: day, endDate: day, congregationId } })
        ).id
        eventIds.push(eventId)
        const scheduleId = (
          await tx.schedule.create({
            data: { eventId, kind: 'programme', status: 'published', name: names[order], congregationId },
          })
        ).id
        const itemId = (await tx.item.create({ data: { eventId, scheduleId, congregationId } })).id
        // The trigger gave the part its room row; the writers put the person there alone.
        await tx.itemRoom.updateMany({ where: { itemId }, data: person })
      }
      const counts = await scheduleSlotCounts(tx as unknown as TransactionClient, eventIds, congregationId)
      read = eventIds.flatMap(id =>
        (counts.get(id) ?? []).map(schedule => [schedule.name, schedule.slots.filled, schedule.holder]),
      )
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  expect(read).toEqual([
    ['Discours', 1, { person: { firstname: 'Paul', lastname: 'L' } }],
    ['Discours invité', 1, { text: 'Jean Martin' }],
  ])
})

// The repeat marker: an event a repetition made, and none other.
it('tells the events a repetition made', async () => {
  let read: unknown
  try {
    await testDb.$transaction(async tx => {
      const stamp = `list-repeated-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: stamp, congregationId } })
      const rule = await tx.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 6,
          startTime: '09:30',
          endTime: '10:00',
          validFrom: '2027-01-01',
          congregationId,
        },
      })
      const day = new Date('2027-03-06T08:30:00Z')
      const event = (recurrenceRuleId: number | null) =>
        tx.event
          .create({
            data: {
              name: 'Prédication',
              startDate: day,
              endDate: day,
              templateId: kind.id,
              recurrenceRuleId,
              ...(recurrenceRuleId == null ? {} : { occurrenceDay: '2027-03-06' }),
              congregationId,
            },
          })
          .then(row => row.id)
      const repeated = await event(rule.id)
      const once = await event(null)
      const found = await repeatedEventIds(tx as unknown as TransactionClient, [repeated, once], congregationId)
      read = { repeated: found.has(repeated), once: found.has(once) }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  expect(read).toEqual({ repeated: true, once: false })
})

// « Types » names no private type to a reader who may see none of its events (nothing private becomes visible by
// another way). Whatever the weeks shown: the offer stays the same as the list loads more.
it('offers every type that is not private, and a private one only to who may see some of its events', async () => {
  let read: unknown
  try {
    await testDb.$transaction(async tx => {
      const stamp = `list-kinds-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const member = (firstname: string) =>
        tx.member.create({ data: { firstname, lastname: 'L', congregationId } }).then(row => row.id)
      const reader = await member('Lise')
      const other = await member('Hugo')
      const kind = (name: string, restricted: boolean, audience: number | null) =>
        tx.eventTemplate
          .create({ data: { name, key: `${stamp}-${name}`, restricted, congregationId } })
          .then(async ({ id }) => {
            if (audience == null) return
            const day = new Date('2027-06-01T18:00:00Z')
            const eventId = (
              await tx.event.create({
                data: { name, startDate: day, endDate: day, templateId: id, restricted: true, congregationId },
              })
            ).id
            await tx.eventAudience.create({ data: { eventId, memberId: audience, congregationId } })
          })
      await kind('Nettoyage', false, null)
      await kind('Anciens', true, reader)
      await kind('Pionniers', true, other)
      const names = async (viewer: Parameters<typeof listKindChoices>[2]) =>
        (await listKindChoices(tx as unknown as TransactionClient, congregationId, viewer)).map(each => each.name)
      read = {
        reader: await names({ prepares: false, memberId: reader, groupIds: [], roleIds: [] }),
        preparer: await names({ prepares: true }),
      }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  expect(read).toEqual({ reader: ['Anciens', 'Nettoyage'], preparer: ['Anciens', 'Nettoyage', 'Pionniers'] })
})

// The calendar merges events for groups at the same hours: each event's groups, only when it is for groups only.
it('names the groups of an event for groups only, and of no other', async () => {
  let read: unknown
  try {
    await testDb.$transaction(async tx => {
      const stamp = `list-groups-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const leader = (await tx.member.create({ data: { firstname: 'Rémi', lastname: 'R', congregationId } })).id
      const other = (await tx.member.create({ data: { firstname: 'Paul', lastname: 'L', congregationId } })).id
      const group = (name: string, responsibleId: number) =>
        tx.publisherGroup.create({ data: { name, adress: '', responsibleId, congregationId } }).then(row => row.id)
      const north = await group('Nord', leader)
      const south = await group('Sud', other)
      const role = (await tx.role.create({ data: { key: `role-${stamp}`, name: 'Pionniers', congregationId } })).id
      const day = new Date('2027-03-14T08:30:00Z')
      const event = async (
        name: string,
        audience: { groupId?: number; roleId?: number; memberId?: number }[],
        restricted = audience.length > 0,
      ) => {
        const id = (await tx.event.create({ data: { name, startDate: day, endDate: day, restricted, congregationId } }))
          .id
        for (const holder of audience)
          await tx.eventAudience.create({ data: { eventId: id, ...holder, congregationId } })
        return id
      }
      const ids = {
        north: await event('Nord', [{ groupId: north }]),
        both: await event('Nord et Sud', [{ groupId: north }, { groupId: south }]),
        withRole: await event('Nord et pionniers', [{ groupId: north }, { roleId: role }]),
        person: await event('Paul', [{ memberId: other }]),
        everyone: await event('Tous', []),
        // Rows without their mark still restrict (seenBy): for groups all the same.
        unmarked: await event('Sud sans marque', [{ groupId: south }], false),
        gone: await event('Ouest', [
          {
            groupId: await group(
              'Ouest',
              (await tx.member.create({ data: { firstname: 'Luc', lastname: 'O', congregationId } })).id,
            ),
          },
        ]),
      }
      // A group deleted takes its audience rows: the event stays private, for no group anyone can name.
      await tx.publisherGroup.deleteMany({ where: { name: 'Ouest', congregationId } })
      const groups = await groupAudiences(tx as unknown as TransactionClient, Object.values(ids), congregationId)
      read = Object.fromEntries(Object.entries(ids).map(([which, id]) => [which, groups.get(id) ?? null]))
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  expect(read).toEqual({
    north: ['Nord'],
    both: ['Nord', 'Sud'],
    withRole: null,
    person: null,
    everyone: null,
    unmarked: ['Sud'],
    gone: null,
  })
})
