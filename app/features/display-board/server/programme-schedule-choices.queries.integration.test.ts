import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// What a programme document's form offers to choose (6c, user 2026-11-29). A type « Semaine », suggesting « Réunion »
// (programme) and « Services » (duties); its meetings from this month on:
//  - in 3 days, « Services », « Visioconférence » (by hand) and « Sono » (a template no type suggests), all published;
//  - in 10 days, « Visioconférence » again and an unnamed duties schedule made without a template (key « services »);
//  - in 12 days, a draft « Visioconférence » (counted apart, as a draft);
//  - long ago, « Nettoyage » (by hand, not offered).
// A type « Autre » suggesting nothing, with no meeting: its unnamed schedules are offered by key all the same.
// A type « Week-end » whose coming meeting holds « Renfort », a template no type suggests: a document may have chosen
// it for « Semaine ». In a congregation of its own, rolled back.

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

async function read(
  stored?: (ids: Record<string, number>) => { templateIds: number[]; names: string[]; keys: string[] },
): Promise<{ choices: Choices; ids: Record<string, number> }> {
  let out: { choices: Choices; ids: Record<string, number> } | undefined
  try {
    await testDb.$transaction(async tx => {
      const stamp = `board-choices-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const kind = (name: string) =>
        tx.eventTemplate.create({ data: { name, key: `${stamp}-${name}`, congregationId } }).then(row => row.id)
      const kindId = await kind('Semaine')
      const other = await kind('Autre')
      const weekend = await kind('Week-end')
      // A type suggesting a programme template and no duties one: its duties are offered by key, its programme isn't.
      const halfway = await kind('Prédication')
      const template = (name: string | null, kindOf: string, key: string | null = null) =>
        tx.scheduleTemplate.create({ data: { name, key, kind: kindOf, congregationId } }).then(row => row.id)
      const programme = await template('Réunion', 'programme')
      const services = await template(null, 'duty', 'services')
      const sono = await template('Sono', 'duty')
      const reinforcement = await template('Renfort', 'duty')
      const gone = await template('Ancien', 'duty')
      await tx.eventKindScheduleTemplate.createMany({
        data: [
          { eventKindId: kindId, scheduleTemplateId: programme, order: 0, congregationId },
          { eventKindId: kindId, scheduleTemplateId: services, order: 1, congregationId },
          { eventKindId: halfway, scheduleTemplateId: programme, order: 0, congregationId },
        ],
      })
      const meeting = async (templateId: number, days: number) => {
        const day = new Date(Date.now() + days * 86_400_000)
        return (
          await tx.event.create({
            data: { name: 'Réunion', startDate: day, endDate: day, status: 'released', templateId, congregationId },
          })
        ).id
      }
      const schedule = (
        eventId: number,
        scheduleTemplateId: number | null,
        label: { name: string } | { key: string },
        status = 'published',
      ) => tx.schedule.create({ data: { eventId, kind: 'duty', status, ...label, scheduleTemplateId, congregationId } })
      const first = await meeting(kindId, 3)
      const second = await meeting(kindId, 10)
      const third = await meeting(kindId, 12)
      const past = await meeting(kindId, -60)
      await schedule(first, services, { key: 'services' })
      await schedule(first, null, { name: 'Visioconférence' })
      await schedule(first, sono, { key: 'services-2' })
      await schedule(second, null, { name: 'Visioconférence' })
      await schedule(second, null, { key: 'services' })
      await schedule(third, null, { name: 'Visioconférence' }, 'draft')
      await schedule(past, null, { name: 'Nettoyage' })
      // A programme made by hand long ago: a document that chose it by name reads it as a programme.
      await tx.schedule.create({
        data: { eventId: past, kind: 'programme', status: 'published', name: 'Annonce', congregationId },
      })
      await schedule(await meeting(weekend, 5), reinforcement, { name: 'Renfort' })
      const ids = { kindId, other, halfway, programme, services, sono, reinforcement, gone }
      const choices = await programmeScheduleChoices(
        db,
        congregationId,
        { prepares: true },
        { [kindId]: stored?.(ids) },
      )
      out = { choices, ids }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

const choice = (key: string, rest: object) => ({ key, suggested: false, meetings: 0, drafts: 0, ...rest })

describe('programmeScheduleChoices', () => {
  it('offers a type’s templates, suggested first, then those its meetings use, then those made without one', async () => {
    const { choices, ids } = await read()
    expect(choices.find(each => each.id === ids.kindId)?.schedules).toEqual([
      choice(`t${ids.programme}`, { templateId: ids.programme, title: 'Réunion', sort: 'programme', suggested: true }),
      choice(`t${ids.services}`, { templateId: ids.services, title: null, sort: 'duty', suggested: true, meetings: 1 }),
      choice(`t${ids.sono}`, { templateId: ids.sono, title: 'Sono', sort: 'duty', meetings: 1 }),
      // Two published coming meetings hold it; the third holds it in draft.
      choice('nVisioconférence', {
        name: 'Visioconférence',
        title: 'Visioconférence',
        sort: 'duty',
        meetings: 2,
        drafts: 1,
      }),
      choice('kservices', { scheduleKey: 'services', title: null, sort: 'duty', meetings: 1 }),
    ])
  })

  // An « Autre évènement » has no template: its events' schedules are unnamed, by key, and can be chosen ahead.
  it('offers a type suggesting no template its unnamed schedules by key, before any meeting holds them', async () => {
    const { choices, ids } = await read()
    expect(choices.find(each => each.id === ids.other)?.schedules).toEqual([
      choice('kprogramme', { scheduleKey: 'programme', title: null, sort: 'programme' }),
      choice('kservices', { scheduleKey: 'services', title: null, sort: 'duty' }),
    ])
  })

  it('still offers what a document chose that nothing shows any more, so it can be unticked', async () => {
    const { choices, ids } = await read(each => ({
      templateIds: [each.gone as number, each.reinforcement as number],
      names: ['Nettoyage', 'Annonce'],
      keys: ['programme'],
    }))
    expect(choices.find(each => each.id === ids.kindId)?.schedules.slice(5)).toEqual([
      choice(`t${ids.gone}`, { templateId: ids.gone, title: 'Ancien', sort: 'duty' }),
      // Chosen for « Semaine », held only by a « Week-end » meeting: offered all the same.
      choice(`t${ids.reinforcement}`, { templateId: ids.reinforcement, title: 'Renfort', sort: 'duty' }),
      choice('nNettoyage', { name: 'Nettoyage', title: 'Nettoyage', sort: 'duty' }),
      choice('nAnnonce', { name: 'Annonce', title: 'Annonce', sort: 'programme' }),
      choice('kprogramme', { scheduleKey: 'programme', title: null, sort: 'programme' }),
    ])
  })

  it('offers by key only the sort a type suggests no template of', async () => {
    const { choices, ids } = await read()
    expect(choices.find(each => each.id === ids.halfway)?.schedules).toEqual([
      choice(`t${ids.programme}`, { templateId: ids.programme, title: 'Réunion', sort: 'programme', suggested: true }),
      choice('kservices', { scheduleKey: 'services', title: null, sort: 'duty' }),
    ])
  })
})
