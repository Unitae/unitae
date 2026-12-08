import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { WeekPlan } from '~/features/display-board/model/week-agenda'
import { parseWeekConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { weekAgendaDocument } from '~/features/display-board/server/week-agenda-document.server'
import { NO_ACCOUNT } from '~/features/events/index.server'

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

// Nouméa, UTC+11 all year: « today » is Saturday 5 December 2026, 09:00 there.
const TZ = 'Pacific/Noumea'
const NOW = new Date('2026-12-04T22:00:00Z')

const ts = Date.now()
let congregationId: number
let kindId: number
let placeId: number
let marieId: number
let groupNordId: number

const config = (overrides: Record<string, unknown> = {}) =>
  parseWeekConfig({ kind: kindId, horizon: 8, text: 'Visioconférence : lien publié.', ...overrides }) as NonNullable<
    ReturnType<typeof parseWeekConfig>
  >

async function plan(viewer: { screen?: boolean; groupId?: number | null } = {}): Promise<WeekPlan> {
  const document = await withScope(congregationId, tx =>
    weekAgendaDocument(tx, congregationId, config(), NOW, NO_ACCOUNT, {
      screen: viewer.screen ?? false,
      groupId: viewer.groupId ?? null,
    }),
  )
  if (document == null) throw new Error('no document')
  return document.plan
}

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Week agenda ${ts}`, slug: `week-agenda-${ts}`, active: true, timezone: TZ },
  })
  congregationId = cong.id

  await withScope(congregationId, async tx => {
    const marie = await tx.member.create({
      data: { firstname: 'Marie', lastname: 'Dupont', isPublisher: true, congregationId },
    })
    const gone = await tx.member.create({
      data: {
        firstname: 'Paul',
        lastname: 'Ancien',
        isPublisher: true,
        congregationId,
        leftAt: new Date('2026-06-01'),
      },
    })
    marieId = marie.id

    const kind = await tx.eventTemplate.create({
      data: { name: 'Réunion pour la prédication', key: `week-${ts}`, congregationId },
    })
    kindId = kind.id
    const place = await tx.eventKindField.create({
      data: { eventKindId: kindId, name: 'Lieu', type: 'text', order: 0, showOnDocuments: true, congregationId },
    })
    placeId = place.id
    await tx.eventKindField.create({
      data: { eventKindId: kindId, name: 'Interne', type: 'text', order: 1, showOnDocuments: false, congregationId },
    })

    const duty = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Conducteurs', congregationId } })
    await tx.eventKindScheduleTemplate.create({
      data: { eventKindId: kindId, scheduleTemplateId: duty.id, inForm: true, congregationId },
    })
    const item = await tx.templateItem.create({
      data: { name: 'Conducteur', scheduleTemplateId: duty.id, congregationId },
    })

    const nord = await tx.publisherGroup.create({
      data: { name: 'Nord', adress: '', responsibleId: marie.id, congregationId },
    })
    groupNordId = nord.id
    const sud = await tx.publisherGroup.create({
      data: { name: 'Sud', adress: '', responsibleId: gone.id, congregationId },
    })

    // Tuesday 09:30, in force from November, its conductor Marie, its place shown.
    const tuesday = await tx.recurrenceRule.create({
      data: {
        eventKindId: kindId,
        weekDay: 2,
        startTime: '09:30',
        endTime: '11:00',
        validFrom: '2026-11-01',
        generatedUntil: '2026-12-31',
        fieldValues: { [place.id]: { value: 'Salle du Royaume', memberId: null } },
        assignees: { [item.id]: marie.id },
        congregationId,
      },
    })
    // Thursday 09:30: its conductor has left the congregation, so the slot reads open.
    await tx.recurrenceRule.create({
      data: {
        eventKindId: kindId,
        weekDay: 4,
        startTime: '09:30',
        endTime: '10:30',
        validFrom: '2026-11-01',
        assignees: { [item.id]: gone.id },
        congregationId,
      },
    })
    // Friday, for chosen people only: left off the sheet.
    await tx.recurrenceRule.create({
      data: {
        eventKindId: kindId,
        weekDay: 5,
        startTime: '18:00',
        endTime: '19:00',
        validFrom: '2026-11-01',
        restricted: true,
        congregationId,
      },
    })
    // Sunday 09:30: one repetition per group, each for that group only.
    for (const group of [nord, sud]) {
      const sunday = await tx.recurrenceRule.create({
        data: {
          eventKindId: kindId,
          weekDay: 0,
          startTime: '09:30',
          endTime: '10:30',
          validFrom: '2026-11-01',
          restricted: true,
          fieldValues: { [place.id]: { value: 'Chez un proclamateur', memberId: null } },
          congregationId,
        },
      })
      await tx.eventAudience.create({
        data: { recurrenceRuleId: sunday.id, groupId: group.id, congregationId },
      })
    }

    // Tuesday 8 December: the occurrence as planned. 15 December: moved on its own but still a draft. 22 December: moved
    // to Wednesday 23 December. 29 December: deleted (no event), so « no meeting ».
    const published = (occurrenceDay: string, startDate: Date) =>
      tx.event.create({
        data: {
          name: 'Réunion',
          startDate,
          endDate: new Date(startDate.getTime() + 90 * 60 * 1000),
          templateId: kindId,
          recurrenceRuleId: tuesday.id,
          occurrenceDay,
          origin: 'job',
          congregationId,
          fieldValues: { create: { fieldId: placeId, value: 'Salle du Royaume', congregationId } },
        },
      })
    const dec8 = await published('2026-12-08', new Date('2026-12-07T22:30:00Z'))
    const dec15 = await published('2026-12-15', new Date('2026-12-15T04:00:00Z'))
    const dec22 = await published('2026-12-22', new Date('2026-12-22T22:30:00Z'))
    for (const [event, status] of [
      [dec8, 'published'],
      [dec15, 'draft'],
      [dec22, 'published'],
    ] as const) {
      await tx.schedule.create({
        data: { eventId: event.id, kind: 'duty', name: 'Conducteurs', status, congregationId },
      })
    }
  })
})

afterAll(async () => {
  await testDb.$disconnect()
})

describe('weekAgendaDocument', () => {
  it('places each repetition in its cell with its displayed fields and its conductors', async () => {
    const result = await plan()
    expect(result.parts).toEqual(['morning', 'noon', 'afternoon', 'evening'])
    const tuesday = result.days.find(day => day.weekDay === 2)
    expect(tuesday?.parts.morning?.[0]).toMatchObject({
      kind: 'rule',
      time: '09:30',
      lines: ['Salle du Royaume'],
      holders: [expect.objectContaining({ person: expect.objectContaining({ id: marieId, firstname: 'Marie' }) })],
    })
  })

  it('reads the slot of a conductor who has left as open', async () => {
    const result = await plan({ screen: true })
    expect(result.days.find(day => day.weekDay === 4)?.parts.morning?.[0]).toMatchObject({
      kind: 'rule',
      holders: [expect.objectContaining({ name: null })],
    })
  })

  it('leaves out a repetition for chosen people only, and a day with none reads empty', async () => {
    const result = await plan()
    expect(result.days.find(day => day.weekDay === 5)?.empty).toBe(true)
    expect(result.days.find(day => day.weekDay === 3)?.empty).toBe(true)
  })

  it('marks the group cell « Votre groupe » on screen only, for the reader of that group', async () => {
    const screen = await plan({ screen: true, groupId: groupNordId })
    const sunday = screen.days.find(day => day.weekDay === 0)?.parts.morning?.[0]
    expect(sunday).toMatchObject({ kind: 'groups' })
    expect(sunday?.kind === 'groups' && sunday.groups.map(group => [group.name, group.mine])).toEqual([
      ['Nord', true],
      ['Sud', false],
    ])
    const paper = await plan()
    const printed = paper.days.find(day => day.weekDay === 0)?.parts.morning?.[0]
    expect(printed?.kind === 'groups' && printed.groups.some(group => group.mine)).toBe(false)
  })

  it('lists a deleted occurrence as no meeting, and a moved published one with its new day, never a draft', async () => {
    const result = await plan()
    const changes = result.changes.filter(
      change => 'day' in change && change.day >= '2026-12-08' && change.day <= '2026-12-29',
    )
    expect(changes).toContainEqual({ kind: 'none', day: '2026-12-29', group: null })
    expect(changes).toContainEqual(expect.objectContaining({ kind: 'moved', day: '2026-12-22', toDay: '2026-12-23' }))
    expect(changes.some(change => 'day' in change && change.day === '2026-12-15')).toBe(false)
    expect(changes.some(change => 'day' in change && change.day === '2026-12-08')).toBe(false)
  })
})
