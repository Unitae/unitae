import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { printablePlan, type TableConfig } from '~/features/display-board/model/table-sheet'
import { tableDocument, tableVersion } from '~/features/display-board/server/table-document.server'
import { type EventViewer, NO_ACCOUNT } from '~/features/events/index.server'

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

// Nouméa, UTC+11 all year. « Today » is Wednesday 2 December 2026, so the current week is 30 November to 6 December.
const TZ = 'Pacific/Noumea'
const NOW = new Date('2026-12-01T22:00:00Z')
const LOCALE = 'fr'
const MARKER = 'Nettoyage hebdomadaire'
const NOTE = 'Consignes de la semaine'

const ts = Date.now()
let congregationId: number
let cleaning: number
let witnessing: number
let cleaningTemplate: number
let otherTemplate: number
let groupCentre: number
let memberOfCentre: number
const eventIds: number[] = []
const groupIds: number[] = []
const memberIds: number[] = []
const templateIds: number[] = []

const config: TableConfig = {
  kindId: 0,
  scheduleTemplateId: 0,
  orientation: 'duties',
  months: 3,
  text: 'Clés chez Paul.',
}

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Table ${ts}`, slug: `table-${ts}`, active: true, timezone: TZ },
  })
  congregationId = cong.id

  await withScope(congregationId, async tx => {
    const responsibleCentre = await tx.member.create({
      data: { firstname: 'Paul', lastname: 'Leroy', isPublisher: true, congregationId },
    })
    const responsibleEst = await tx.member.create({
      data: { firstname: 'Lise', lastname: 'Roux', isPublisher: true, congregationId },
    })
    const centre = await tx.publisherGroup.create({
      data: { name: 'Centre', adress: '', responsibleId: responsibleCentre.id, congregationId },
    })
    const est = await tx.publisherGroup.create({
      data: { name: 'Est', adress: '', responsibleId: responsibleEst.id, congregationId },
    })
    groupCentre = centre.id
    groupIds.push(centre.id, est.id)
    const anna = await tx.member.create({
      data: { firstname: 'Marie', lastname: 'Dupont', isPublisher: true, congregationId, publisherGroupId: centre.id },
    })
    memberOfCentre = anna.id
    memberIds.push(responsibleCentre.id, responsibleEst.id, anna.id)

    const kind = await tx.eventTemplate.create({
      data: { name: 'Semaine de nettoyage', key: `cleaning-${ts}`, congregationId, wholeDays: true, durationDays: 7 },
    })
    const other = await tx.eventTemplate.create({
      data: { name: 'Témoignage public', key: `witnessing-${ts}`, congregationId, wholeDays: true, durationDays: 2 },
    })
    cleaning = kind.id
    witnessing = other.id

    const duty = await tx.scheduleTemplate.create({ data: { name: 'Nettoyage', kind: 'duty', congregationId } })
    // The duty is held by a group: the schedule offers one column per group.
    await tx.templateItem.create({
      data: { name: 'Groupe chargé', scheduleTemplateId: duty.id, allowsGroup: true, congregationId },
    })
    const dutyOther = await tx.scheduleTemplate.create({ data: { name: 'Points', kind: 'duty', congregationId } })
    cleaningTemplate = duty.id
    otherTemplate = dutyOther.id
    templateIds.push(duty.id, dutyOther.id)

    const marker = await tx.eventKindField.create({
      data: {
        eventKindId: cleaning,
        name: MARKER,
        type: 'choice',
        options: [MARKER, 'Autre'],
        order: 0,
        showOnDocuments: true,
        congregationId,
      },
    })
    const note = await tx.eventKindField.create({
      data: { eventKindId: cleaning, name: NOTE, type: 'longText', order: 1, showOnDocuments: true, congregationId },
    })
    await tx.eventKindField.create({
      data: { eventKindId: cleaning, name: 'Interne', type: 'text', order: 2, showOnDocuments: false, congregationId },
    })

    async function event(
      name: string,
      templateId: number,
      start: string,
      end: string,
      scheduleTemplate: number,
      status: 'published' | 'draft',
    ) {
      const created = await tx.event.create({
        data: {
          name,
          startDate: new Date(start),
          endDate: new Date(end),
          allDay: true,
          templateId,
          congregationId,
        },
      })
      eventIds.push(created.id)
      const schedule = await tx.schedule.create({
        data: {
          eventId: created.id,
          scheduleTemplateId: scheduleTemplate,
          kind: 'duty',
          status,
          name: 'Nettoyage',
          congregationId,
        },
      })
      return { eventId: created.id, scheduleId: schedule.id }
    }

    // Past week, not shown.
    await event(
      'Passée',
      cleaning,
      '2026-11-23T00:00:00+11:00',
      '2026-11-29T23:59:00+11:00',
      cleaningTemplate,
      'published',
    )
    // This week, published: a group holds the duty, the marker and the note are shown.
    const week1 = await event(
      'Cette semaine',
      cleaning,
      '2026-11-30T00:00:00+11:00',
      '2026-12-06T23:59:00+11:00',
      cleaningTemplate,
      'published',
    )
    await tx.item.create({
      data: {
        name: 'Groupe chargé',
        order: 0,
        eventId: week1.eventId,
        scheduleId: week1.scheduleId,
        assigneeGroupId: centre.id,
        congregationId,
      },
    })
    await tx.eventFieldValue.create({
      data: { eventId: week1.eventId, fieldId: marker.id, value: MARKER, congregationId },
    })
    await tx.eventFieldValue.create({
      data: { eventId: week1.eventId, fieldId: note.id, value: 'Clés chez Paul', congregationId },
    })
    // Next week, still a draft: never shown.
    await event(
      'Brouillon',
      cleaning,
      '2026-12-07T00:00:00+11:00',
      '2026-12-13T23:59:00+11:00',
      cleaningTemplate,
      'draft',
    )
    // Two weeks on, published with a person in the duty.
    const week3 = await event(
      'Dans deux semaines',
      cleaning,
      '2026-12-14T00:00:00+11:00',
      '2026-12-20T23:59:00+11:00',
      cleaningTemplate,
      'published',
    )
    await tx.item.create({
      data: {
        name: 'Groupe chargé',
        order: 0,
        eventId: week3.eventId,
        scheduleId: week3.scheduleId,
        assigneeId: anna.id,
        congregationId,
      },
    })
    // Another type's event in the window: not shown.
    await event(
      'Témoignage',
      witnessing,
      '2026-12-05T00:00:00+11:00',
      '2026-12-06T23:59:00+11:00',
      otherTemplate,
      'published',
    )
    // A schedule of another template for the same type: not this table's.
    await event(
      'Autre planning',
      cleaning,
      '2026-12-28T00:00:00+11:00',
      '2026-12-31T23:59:00+11:00',
      otherTemplate,
      'published',
    )
  })
  config.kindId = cleaning
  config.scheduleTemplateId = cleaningTemplate
})

afterAll(async () => {
  await withScope(congregationId, async tx => {
    await tx.event.deleteMany({ where: { id: { in: eventIds } } })
    await tx.eventKindField.deleteMany({ where: { eventKindId: { in: [cleaning, witnessing] } } })
    await tx.eventTemplate.deleteMany({ where: { id: { in: [cleaning, witnessing] } } })
    await tx.scheduleTemplate.deleteMany({ where: { id: { in: templateIds } } })
    await tx.publisherGroup.deleteMany({ where: { id: { in: groupIds } } })
    await tx.member.deleteMany({ where: { id: { in: memberIds } } })
  })
  await testDb.congregation.delete({ where: { id: congregationId } })
  await testDb.$disconnect()
})

const memberViewer = (): EventViewer => ({
  prepares: false,
  memberId: memberOfCentre,
  groupIds: [groupCentre],
  roleIds: [],
})

function run(overrides: Partial<TableConfig>, viewer: EventViewer = NO_ACCOUNT) {
  return withScope(congregationId, tx =>
    tableDocument(tx, congregationId, { ...config, ...overrides }, NOW, LOCALE, viewer),
  )
}

describe('tableVersion', () => {
  // « À jour au » and the readers' notices follow the cells: a group moved to another week changes the table.
  it('moves when a duty of a listed event changes hands', async () => {
    const changed = new Date('2030-01-01T00:00:00Z')
    const version = await withScope(congregationId, async tx => {
      const item = await tx.item.findFirstOrThrow({
        where: {
          event: { templateId: cleaning },
          schedule: { status: 'published', scheduleTemplateId: cleaningTemplate },
        },
        select: { id: true, updatedAt: true },
      })
      await tx.item.update({ where: { id: item.id }, data: { updatedAt: changed } })
      const read = await tableVersion(tx, congregationId, config, NOW, NO_ACCOUNT)
      await tx.item.update({ where: { id: item.id }, data: { updatedAt: item.updatedAt } })
      return read
    })

    expect(version).toEqual(changed)
  })
})

describe('tableDocument', () => {
  it('lists the published events of the type and schedule from the current week on, one row each', async () => {
    const { type, plan } = await run({})

    expect(type).toBe('table')
    expect(plan.orientation).toBe('duties')
    expect(plan.rows.map(row => row.label)).toEqual(['30 nov. – 6 déc.', '14 – 20 déc.'])
    expect(plan.rows[0]?.current).toBe(true)
    expect(plan.rows[1]?.current).toBe(false)
  })

  it('makes a column per duty, with the group, the person or nobody in each cell', async () => {
    const { plan } = await run({})

    expect(plan.columns.map(column => column.label)).toEqual(['Groupe chargé'])
    expect(plan.rows.map(row => row.cells.map(cell => cell.text))).toEqual([['CENTRE'], ['Marie D.']])
    expect(plan.rows[1]?.cells[0]).toMatchObject({ person: { firstname: 'Marie', lastname: 'Dupont' }, mine: false })
  })

  it('shows the marker of a row from its displayed choice answers only', async () => {
    const { plan } = await run({})

    expect(plan.rows[0]).toMatchObject({ markers: [MARKER] })
    expect(plan.rows[1]).toMatchObject({ markers: [] })
  })

  it('never prints a text answer on its row: the text of the document is the one instruction', async () => {
    const { plan } = await run({})

    expect(plan.rows[0]).not.toHaveProperty('notes')
  })

  // The groups layout needs a schedule held by groups and rows that hold no person or text: the second week holds a
  // person, so the table falls back to one column per duty, whatever the stored layout.
  it('falls back to one column per duty when a row holds a person, even for the groups orientation', async () => {
    const { plan } = await run({ orientation: 'groups' })

    expect(plan.orientation).toBe('duties')
    expect(plan.columns.map(column => column.label)).toEqual(['Groupe chargé'])
    expect(plan.rows.map(row => row.cells.map(cell => cell.text))).toEqual([['CENTRE'], ['Marie D.']])
  })

  it('keeps an event for a reader with no audience only to its readers', async () => {
    const restricted = await withScope(congregationId, async tx => {
      const created = await tx.event.create({
        data: {
          name: 'Privé',
          startDate: new Date('2026-12-07T00:00:00+11:00'),
          endDate: new Date('2026-12-13T23:59:00+11:00'),
          allDay: true,
          restricted: true,
          templateId: cleaning,
          congregationId,
        },
      })
      eventIds.push(created.id)
      await tx.schedule.create({
        data: {
          eventId: created.id,
          scheduleTemplateId: cleaningTemplate,
          kind: 'duty',
          status: 'published',
          name: 'Nettoyage',
          congregationId,
        },
      })
      await tx.eventAudience.create({
        data: { eventId: created.id, groupId: groupCentre, congregationId },
      })
      return created.id
    })

    const forPaper = await run({})
    expect(printablePlan(forPaper.plan).rows.map(row => row.id)).not.toContain(restricted)

    const forCentre = await run({}, memberViewer())
    const row = forCentre.plan.rows.find(each => each.id === restricted)
    expect(row).toMatchObject({ restricted: true })
  })

  it('shows nothing from another congregation', async () => {
    const other = await testDb.congregation.create({
      data: { name: `Table other ${ts}`, slug: `table-other-${ts}`, active: true, timezone: TZ },
    })
    try {
      const { plan } = await withScope(other.id, tx => tableDocument(tx, other.id, config, NOW, LOCALE, NO_ACCOUNT))
      expect(plan.rows).toEqual([])
    } finally {
      await testDb.congregation.delete({ where: { id: other.id } })
    }
  })

  it('lists no event of an unknown schedule', async () => {
    const { plan } = await run({ scheduleTemplateId: 999_999_999 })
    expect(plan.rows).toEqual([])
    expect(plan.columns).toEqual([])
  })
})
