import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { EventTemplateKey } from '~/features/events/model/event-template.type'
import { type FixtureItem, type FixtureSchedule, writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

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

const { listSlotCandidateFacts } = await import('./slot-candidate-facts.server')

const ts = Date.now()
let congregationId: number
let event: { id: number; templateId: number | null; startDate: Date; endDate: Date; itemIds: number[] }
let freeform: { id: number; templateId: number | null; startDate: Date; endDate: Date }
let editedPartId: number
let editedServiceId: number
// visitor: an external speaker who gave this part in the spring. guest: an external speaker on another part.
let visitorId: number
let guestId: number
// regular: did the part twice. never: never did it. away: declared an absence over the event. busy: holds
// another part of the event. elsewhere: did the same part on another template. reader: was the second speaker.
const members: Record<'regular' | 'never' | 'away' | 'busy' | 'elsewhere' | 'reader' | 'sono', number> = {
  regular: 0,
  never: 0,
  away: 0,
  busy: 0,
  elsewhere: 0,
  reader: 0,
  sono: 0,
}

beforeAll(async () => {
  congregationId = (
    await testDb.congregation.create({ data: { name: `Facts ${ts}`, slug: `facts-${ts}`, active: true } })
  ).id

  await withScope(congregationId, async tx => {
    for (const key of Object.keys(members) as (keyof typeof members)[]) {
      members[key] = (await tx.member.create({ data: { firstname: key, lastname: 'Test', congregationId } })).id
    }
    const author = await tx.userAccount.create({
      data: { email: `facts-author-${ts}@test.com`, password: 'hashed', active: true, congregationId },
    })
    const awayAccount = await tx.userAccount.create({
      data: {
        email: `facts-away-${ts}@test.com`,
        password: 'hashed',
        active: true,
        congregationId,
        memberId: members.away,
      },
    })

    const meeting = await tx.eventTemplate.create({ data: { name: 'Semaine', key: `week-${ts}`, congregationId } })
    const other = await tx.eventTemplate.create({ data: { name: 'Autre', key: `other-${ts}`, congregationId } })
    const dayOff = await tx.eventTemplate.create({
      data: { name: 'Absence', key: EventTemplateKey.DayOff, congregationId },
    })

    visitorId = (await tx.externalSpeaker.create({ data: { name: 'Thomas Girard', congregationId } })).id
    guestId = (await tx.externalSpeaker.create({ data: { name: 'Paul Martin', congregationId } })).id

    // Each meeting's programme (and its duties, where it has any) with its items, written through the fixture.
    const at = async (
      day: string,
      templateId: number | null,
      content: { schedules?: FixtureSchedule[]; items?: FixtureItem[] } = {},
      createdById = author.id,
    ) => {
      const startDate = new Date(`${day}T17:00:00Z`)
      const endDate = new Date(`${day}T19:00:00Z`)
      const written = await writeFixtureEvent(
        tx,
        congregationId,
        { name: 'Réunion', templateId, startDate, endDate, createdById },
        content,
      )
      return { id: written.eventId, templateId, startDate, endDate, itemIds: written.itemIds }
    }
    const part = (name: string, assigneeId: number | null, assistantId: number | null = null): FixtureItem => ({
      name,
      section: 'Joyaux',
      assigneeId,
      assistantId,
    })
    const programme: FixtureSchedule[] = [{ kind: 'programme' }]
    const programmeAndDuties: FixtureSchedule[] = [{ kind: 'programme' }, { kind: 'duty' }]

    event = await at('2026-11-12', meeting.id, {
      schedules: programmeAndDuties,
      items: [
        part('Lecture de la Bible', members.never),
        part('Discours', members.busy),
        { name: 'Discours public', section: 'Joyaux', externalSpeakerId: guestId },
        { name: 'Sono', kind: 'duty' },
      ],
    })
    freeform = await at('2026-11-12', null)
    await at('2024-03-01', meeting.id, {
      schedules: programme,
      items: [part('Lecture de la Bible', members.regular)],
    })
    await at('2025-08-18', meeting.id, {
      schedules: programmeAndDuties,
      items: [
        part(' lecture de la bible', members.regular, members.reader),
        { name: 'Sono', kind: 'duty', assigneeId: members.sono },
      ],
    })
    await at('2026-06-01', other.id, { schedules: programme, items: [part('Lecture de la Bible', members.elsewhere)] })
    // A future time does not make it « the last time ».
    await at('2026-12-10', meeting.id, { schedules: programme, items: [part('Lecture de la Bible', members.never)] })
    await at('2026-03-14', meeting.id, {
      schedules: programme,
      items: [{ name: 'Lecture de la Bible', section: 'Joyaux', externalSpeakerId: visitorId }],
    })
    editedPartId = event.itemIds[0]
    editedServiceId = event.itemIds[3]

    // An absence on the person's record, and a leftover day-off event on the same days, which must not count twice.
    const dayOffEvent = await tx.event.create({
      data: {
        name: 'Absence',
        templateId: dayOff.id,
        startDate: new Date('2026-11-10T00:00:00Z'),
        endDate: new Date('2026-11-16T23:59:00Z'),
        createdById: awayAccount.id,
        congregationId,
      },
    })
    await tx.absence.create({
      data: {
        startDate: dayOffEvent.startDate,
        endDate: dayOffEvent.endDate,
        memberId: members.away,
        accountId: awayAccount.id,
        congregationId,
      },
    })
  })
})

afterAll(async () => {
  if (congregationId) {
    await withScope(congregationId, async tx => {
      await tx.absence.deleteMany({})
      await tx.event.deleteMany({})
      await tx.externalSpeaker.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.userAccount.deleteMany({})
      await tx.member.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id: congregationId } })
  }
  await testDb.$disconnect()
})

const partTarget = (slot: 'assignee' | 'assistant') => ({
  kind: 'part' as const,
  assignmentId: editedPartId,
  partName: 'Lecture de la Bible',
  partSection: 'Joyaux',
  slot,
})

describe('listSlotCandidateFacts', () => {
  it('gives the last time each person held the slot, over every past event of the template', async () => {
    const facts = await withScope(congregationId, tx =>
      listSlotCandidateFacts(tx, { viewer: { prepares: true }, event, congregationId, target: partTarget('assignee') }),
    )
    expect(facts.lastAssignedAt).toEqual({ [members.regular]: new Date('2025-08-18T17:00:00Z').toISOString() })
  })

  it('counts the second speaker slot on its own', async () => {
    const facts = await withScope(congregationId, tx =>
      listSlotCandidateFacts(tx, {
        viewer: { prepares: true },
        event,
        congregationId,
        target: partTarget('assistant'),
      }),
    )
    expect(facts.lastAssignedAt).toEqual({ [members.reader]: new Date('2025-08-18T17:00:00Z').toISOString() })
  })

  it('gives the absence that covers the event, for whoever declared one', async () => {
    const facts = await withScope(congregationId, tx =>
      listSlotCandidateFacts(tx, { viewer: { prepares: true }, event, congregationId, target: partTarget('assignee') }),
    )
    expect(facts.absences).toEqual({
      [members.away]: {
        startDate: new Date('2026-11-10T00:00:00Z').toISOString(),
        endDate: new Date('2026-11-16T23:59:00Z').toISOString(),
      },
    })
  })

  it('lists what each person already holds at the event, leaving out the slot being edited', async () => {
    const facts = await withScope(congregationId, tx =>
      listSlotCandidateFacts(tx, { viewer: { prepares: true }, event, congregationId, target: partTarget('assignee') }),
    )
    expect(facts.elsewhere).toEqual({ [members.busy]: ['Discours'] })
  })

  it('works the same way for a service', async () => {
    const facts = await withScope(congregationId, tx =>
      listSlotCandidateFacts(tx, {
        viewer: { prepares: true },
        event,
        congregationId,
        target: { kind: 'service', assignmentId: editedServiceId, serviceName: 'Sono' },
      }),
    )
    expect(facts.lastAssignedAt).toEqual({ [members.sono]: new Date('2025-08-18T17:00:00Z').toISOString() })
    expect(facts.elsewhere).toEqual({ [members.never]: ['Lecture de la Bible'], [members.busy]: ['Discours'] })
  })

  // External speakers take the main slot only: their own history, and what else they give at the event.
  it('gives external speakers their last time on the slot and their other parts at the event', async () => {
    const facts = await withScope(congregationId, tx =>
      listSlotCandidateFacts(tx, { viewer: { prepares: true }, event, congregationId, target: partTarget('assignee') }),
    )
    expect(facts.speakers).toEqual({
      lastAssignedAt: { [visitorId]: new Date('2026-03-14T17:00:00Z').toISOString() },
      elsewhere: { [guestId]: ['Discours public'] },
    })
  })

  it('says nothing of external speakers for a slot they cannot take', async () => {
    const reader = await withScope(congregationId, tx =>
      listSlotCandidateFacts(tx, {
        viewer: { prepares: true },
        event,
        congregationId,
        target: partTarget('assistant'),
      }),
    )
    expect(reader.speakers).toEqual({ lastAssignedAt: {}, elsewhere: {} })
  })

  it('has no history to give on an event without a template', async () => {
    const facts = await withScope(congregationId, tx =>
      listSlotCandidateFacts(tx, {
        viewer: { prepares: true },
        event: freeform,
        congregationId,
        target: partTarget('assignee'),
      }),
    )
    expect(facts.lastAssignedAt).toEqual({})
    expect(Object.keys(facts.absences)).toEqual([String(members.away)])
  })
})
