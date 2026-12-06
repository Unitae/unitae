import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { EventsListConfig } from '~/features/display-board/model/events-list-sheet'
import { eventsListDocument } from '~/features/display-board/server/events-list-document.server'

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

// Nouméa, UTC+11 all year. « Today » is 5 December 2026, 09:00 there.
const TZ = 'Pacific/Noumea'
const NOW = new Date('2026-12-04T22:00:00Z')
const LOCALE = 'fr'

const ts = Date.now()
let congregationId: number
let otherCongregationId: number
let convention: number
let memorial: number
let unlisted: number

const SHOWN = 'Lieu'
const PERSON = 'Concerne'

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Events list ${ts}`, slug: `events-list-${ts}`, active: true, timezone: TZ },
  })
  congregationId = cong.id
  const other = await testDb.congregation.create({
    data: { name: `Events list other ${ts}`, slug: `events-list-other-${ts}`, active: true, timezone: TZ },
  })
  otherCongregationId = other.id

  await withScope(congregationId, async tx => {
    const member = await tx.member.create({
      data: { firstname: 'Marie', lastname: 'Dupont', isPublisher: true, congregationId },
    })

    const conventionKind = await tx.eventTemplate.create({
      data: { name: 'Convention', key: `convention-${ts}`, congregationId, wholeDays: true, durationDays: 3 },
    })
    const memorialKind = await tx.eventTemplate.create({
      data: { name: 'Mémorial', key: `memorial-${ts}`, congregationId },
    })
    const otherKind = await tx.eventTemplate.create({
      data: { name: 'Autre', key: `other-${ts}`, congregationId },
    })
    convention = conventionKind.id
    memorial = memorialKind.id
    unlisted = otherKind.id

    const shown = await tx.eventKindField.create({
      data: { eventKindId: convention, name: SHOWN, type: 'text', order: 0, showOnDocuments: true, congregationId },
    })
    const hidden = await tx.eventKindField.create({
      data: {
        eventKindId: convention,
        name: 'Interne',
        type: 'text',
        order: 1,
        showOnDocuments: false,
        congregationId,
      },
    })
    const person = await tx.eventKindField.create({
      data: { eventKindId: memorial, name: PERSON, type: 'person', order: 0, showOnDocuments: true, congregationId },
    })
    // A question of the Autre kind, answered on a Convention event after « Changer le type ».
    const stale = await tx.eventKindField.create({
      data: { eventKindId: unlisted, name: 'Ancien', type: 'text', order: 0, showOnDocuments: true, congregationId },
    })

    async function event(
      name: string,
      templateId: number,
      startDate: string,
      endDate: string,
      options: { allDay?: boolean; schedule?: 'published' | 'draft' | null; status?: string } = {},
    ) {
      const created = await tx.event.create({
        data: {
          name,
          templateId,
          startDate: new Date(startDate),
          endDate: new Date(endDate),
          allDay: options.allDay ?? false,
          status: options.status ?? 'draft',
          congregationId,
        },
      })
      if (options.schedule) {
        await tx.schedule.create({
          data: { eventId: created.id, kind: 'programme', key: 'programme', status: options.schedule, congregationId },
        })
      }
      return created
    }

    // Today, 19:00–21:00 in Nouméa, published: listed.
    await event('Réunion du soir', memorial, '2026-12-05T08:00:00Z', '2026-12-05T10:00:00Z', {
      schedule: 'published',
    })
    await event('Brouillon', memorial, '2026-12-06T08:00:00Z', '2026-12-06T10:00:00Z', { schedule: 'draft' })
    // A kind's event with no schedule at all: listed only when released.
    await event('Sans planning libéré', memorial, '2026-12-07T08:00:00Z', '2026-12-07T10:00:00Z', {
      status: 'released',
    })
    await event('Sans planning brouillon', memorial, '2026-12-08T08:00:00Z', '2026-12-08T10:00:00Z')
    // Yesterday: behind the window.
    await event('Hier', memorial, '2026-12-03T08:00:00Z', '2026-12-03T10:00:00Z', { schedule: 'published' })
    // A whole-day convention begun two days ago and ending tomorrow: still under way, listed.
    await event('Convention en cours', convention, '2026-12-02T13:00:00Z', '2026-12-06T12:59:00Z', {
      allDay: true,
      schedule: 'published',
    })
    // Four months on: beyond a 3-month horizon, within 6.
    await event('Dans quatre mois', convention, '2027-04-10T08:00:00Z', '2027-04-10T10:00:00Z', {
      schedule: 'published',
    })
    // A kind the document does not list.
    await event('Autre type', unlisted, '2026-12-10T08:00:00Z', '2026-12-10T10:00:00Z', { schedule: 'published' })

    // The answers: a shown text answer, a hidden one, a person's name on a Mémorial meeting, a stale answer.
    const inCurrent = await tx.event.findFirstOrThrow({ where: { congregationId, name: 'Convention en cours' } })
    await tx.eventFieldValue.create({
      data: { eventId: inCurrent.id, fieldId: shown.id, value: 'Salle principale', congregationId },
    })
    await tx.eventFieldValue.create({
      data: { eventId: inCurrent.id, fieldId: hidden.id, value: 'Secret', congregationId },
    })
    await tx.eventFieldValue.create({
      data: { eventId: inCurrent.id, fieldId: stale.id, value: 'Ancienne réponse', congregationId },
    })
    const meeting = await tx.event.findFirstOrThrow({ where: { congregationId, name: 'Réunion du soir' } })
    await tx.eventFieldValue.create({
      data: { eventId: meeting.id, fieldId: person.id, value: '', memberId: member.id, congregationId },
    })
  })

  await withScope(otherCongregationId, async tx => {
    const kind = await tx.eventTemplate.create({
      data: { name: 'Autre paroisse', key: `elsewhere-${ts}`, congregationId: otherCongregationId },
    })
    const event = await tx.event.create({
      data: {
        name: 'Ailleurs',
        templateId: kind.id,
        startDate: new Date('2026-12-05T08:00:00Z'),
        endDate: new Date('2026-12-05T10:00:00Z'),
        status: 'released',
        congregationId: otherCongregationId,
      },
    })
    expect(event.id).toBeGreaterThan(0)
  })
})

afterAll(async () => {
  await testDb.$disconnect()
})

function configOf(overrides: Partial<EventsListConfig> = {}): EventsListConfig {
  return { kinds: [convention, memorial], horizon: 'all', showHours: true, text: '', ...overrides }
}

function namesOf(plan: { groups: { entries: { title: string | null }[] }[] }): (string | null)[] {
  return plan.groups.flatMap(group => group.entries.map(entry => entry.title))
}

describe('the events list document', () => {
  // An event has no status (D64): the list holds every event of the chosen kinds, its drafts and bare ones included.
  it('lists the events of the chosen kinds, drafts included, from today, and nothing else', async () => {
    const document = await withScope(congregationId, db =>
      eventsListDocument(db, congregationId, configOf(), NOW, LOCALE, { prepares: true }),
    )

    expect(document.type).toBe(DynamicType.EventsList)
    expect(document.plan.groups.map(group => group.name)).toEqual(['Convention', 'Mémorial'])
    expect(namesOf(document.plan)).toEqual([
      'Convention en cours',
      'Dans quatre mois',
      'Réunion du soir',
      'Brouillon',
      'Sans planning libéré',
      'Sans planning brouillon',
    ])
  })

  it('keeps to the horizon in months, exclusive', async () => {
    const document = await withScope(congregationId, db =>
      eventsListDocument(db, congregationId, configOf({ horizon: 3 }), NOW, LOCALE, { prepares: true }),
    )

    expect(namesOf(document.plan)).not.toContain('Dans quatre mois')
    expect(namesOf(document.plan)).toContain('Convention en cours')
  })

  it('reaches four months on with a 6-month horizon', async () => {
    const document = await withScope(congregationId, db =>
      eventsListDocument(db, congregationId, configOf({ horizon: 6 }), NOW, LOCALE, { prepares: true }),
    )

    expect(namesOf(document.plan)).toContain('Dans quatre mois')
  })

  it('prints only the answers to the kind’s displayed questions, under their names', async () => {
    const document = await withScope(congregationId, db =>
      eventsListDocument(db, congregationId, configOf(), NOW, LOCALE, { prepares: true }),
    )
    const entries = document.plan.groups.flatMap(group => group.entries)
    const current = entries.find(entry => entry.title === 'Convention en cours')
    const meeting = entries.find(entry => entry.title === 'Réunion du soir')

    expect(current?.fields).toEqual([{ label: SHOWN, lines: ['Salle principale'], person: false }])
    expect(meeting?.fields).toEqual([{ label: PERSON, lines: ['Marie DUPONT'], person: true }])
    expect(JSON.stringify(document.plan)).not.toContain('Secret')
    expect(JSON.stringify(document.plan)).not.toContain('Ancienne réponse')
  })

  it('never shows another congregation’s events', async () => {
    const document = await withScope(congregationId, db =>
      eventsListDocument(db, congregationId, configOf({ kinds: [convention, memorial, unlisted] }), NOW, LOCALE, {
        prepares: true,
      }),
    )

    expect(namesOf(document.plan)).not.toContain('Ailleurs')
  })

  it('lists nothing for a document with no kind chosen', async () => {
    const document = await withScope(congregationId, db =>
      eventsListDocument(db, congregationId, configOf({ kinds: [] }), NOW, LOCALE, { prepares: true }),
    )
    expect(document.plan.groups).toEqual([])
  })
})
