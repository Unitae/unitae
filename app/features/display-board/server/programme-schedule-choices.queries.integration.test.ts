import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// What a programme document's form offers to choose (6c, user 2026-11-29): per event type, the schedules of its
// templates, by template, and the schedules added by hand to its coming meetings, by name, each with how many meetings
// hold it. One type « Semaine », suggesting « Réunion » (programme) and « Services » (duties); its coming meetings:
// one holds « Services », « Visioconférence » (by hand) and « Sono » (a template the type does not suggest), another
// « Visioconférence » again; a past one « Nettoyage » (by hand, before this month: not offered).

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { programmeScheduleChoices } = await import('./programme-schedule-choices.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

type Choices = Awaited<ReturnType<typeof programmeScheduleChoices>>

async function read(stored?: {
  templateIds: number[]
  names: string[]
  keys?: string[]
}): Promise<{ choices: Choices; ids: Record<string, number> }> {
  let out: { choices: Choices; ids: Record<string, number> } | undefined
  try {
    await testDb.$transaction(async tx => {
      const stamp = `board-choices-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const kindId = (await tx.eventTemplate.create({ data: { name: 'Semaine', key: stamp, congregationId } })).id
      const template = (name: string | null, kind: string, key: string | null = null) =>
        tx.scheduleTemplate.create({ data: { name, key, kind, congregationId } }).then(row => row.id)
      const programme = await template('Réunion', 'programme')
      const services = await template(null, 'duty', 'services')
      const sono = await template('Sono', 'duty')
      const gone = await template('Ancien', 'duty')
      await tx.eventKindScheduleTemplate.createMany({
        data: [
          { eventKindId: kindId, scheduleTemplateId: programme, order: 0, congregationId },
          { eventKindId: kindId, scheduleTemplateId: services, order: 1, congregationId },
        ],
      })
      const meeting = async (days: number) => {
        const day = new Date(Date.now() + days * 86_400_000)
        return (
          await tx.event.create({
            data: {
              name: 'Réunion',
              startDate: day,
              endDate: day,
              status: 'released',
              templateId: kindId,
              congregationId,
            },
          })
        ).id
      }
      const schedule = (eventId: number, scheduleTemplateId: number | null, name: string | null, key: string | null) =>
        tx.schedule.create({ data: { eventId, kind: 'duty', name, key, scheduleTemplateId, congregationId } })
      const first = await meeting(3)
      const second = await meeting(10)
      const past = await meeting(-60)
      await schedule(first, services, null, 'services')
      await schedule(first, null, 'Visioconférence', null)
      await schedule(first, sono, null, 'services-2')
      await schedule(second, null, 'Visioconférence', null)
      // Made without a template and unnamed (as a type with no duties template gets one): offered by its key.
      await schedule(second, null, null, 'services')
      await schedule(past, null, 'Nettoyage', null)
      const ids = { kindId, programme, services, sono, gone }
      const choices = await programmeScheduleChoices(db, congregationId, {
        [kindId]:
          stored == null
            ? undefined
            : {
                templateIds: stored.templateIds.map(id => (id === -1 ? gone : id)),
                names: stored.names,
                keys: stored.keys ?? [],
              },
      })
      out = { choices, ids }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

describe('programmeScheduleChoices', () => {
  it('offers a type’s templates, suggested first, then those its meetings use, then the schedules added by hand by name', async () => {
    const { choices, ids } = await read()
    const kind = choices.find(each => each.id === ids.kindId)
    expect(kind?.schedules).toEqual([
      {
        key: `t${String(ids.programme)}`,
        templateId: ids.programme,
        title: 'Réunion',
        sort: 'programme',
        suggested: true,
        meetings: 0,
      },
      {
        key: `t${String(ids.services)}`,
        templateId: ids.services,
        title: null,
        sort: 'duty',
        suggested: true,
        meetings: 1,
      },
      { key: `t${String(ids.sono)}`, templateId: ids.sono, title: 'Sono', sort: 'duty', suggested: false, meetings: 1 },
      {
        key: 'nVisioconférence',
        name: 'Visioconférence',
        title: 'Visioconférence',
        sort: 'duty',
        suggested: false,
        meetings: 2,
      },
      { key: 'kservices', scheduleKey: 'services', title: null, sort: 'duty', suggested: false, meetings: 1 },
    ])
  })

  it('still offers what a document chose that nothing shows any more, so it can be unticked', async () => {
    const { choices, ids } = await read({ templateIds: [-1], names: ['Nettoyage'], keys: ['programme'] })
    const kind = choices.find(each => each.id === ids.kindId)
    expect(kind?.schedules.slice(5)).toEqual([
      {
        key: `t${String(ids.gone)}`,
        templateId: ids.gone,
        title: 'Ancien',
        sort: 'duty',
        suggested: false,
        meetings: 0,
      },
      { key: 'nNettoyage', name: 'Nettoyage', title: 'Nettoyage', sort: 'duty', suggested: false, meetings: 0 },
      { key: 'kprogramme', scheduleKey: 'programme', title: null, sort: 'programme', suggested: false, meetings: 0 },
    ])
  })
})
