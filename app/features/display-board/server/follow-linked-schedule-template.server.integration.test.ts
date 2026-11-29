import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// A type comes to suggest a schedule template while a board document chose its unnamed schedules of that sort by key
// (user, 2026-11-29: automatic). The type's first template of that sort takes over what the key stood for, and a key
// never matches its schedules: the document gains the template, and keeps the key for the meetings made before. A
// second template of a sort is a schedule of its own no key ever chose: no document gains it, not even one that ticked
// the first. A type « Semaine » the first document lists by
// the « services » key, and a type « Week-end » it lists the same way, untouched; a second document choosing
// « Semaine » by a name only; a third by the « programme » key only; a fourth already holding the template; an older
// document, untouched. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { getDynamicDocumentData } = await import('./dynamic-documents.server')
const { addKindScheduleTemplate, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

type Kinds = { kindId: string; scheduleTemplateIds: string[]; scheduleNames: string[]; scheduleKeys: string[] }[]

interface Read {
  before: string[]
  after: string[]
  first: Kinds
  second: Kinds
  programmeOnly: Kinds
  holding: Kinds
  /** The older document's configuration, as stored before and after. */
  older: [unknown, unknown]
  /** What the add returned of the documents it moved. */
  followed: unknown
}

/**
 * `via`: « Utiliser » a duties template on the type's page, a second one when it uses one already, or the type's first
 * parts making its programme template.
 */
async function read(via: 'add' | 'second' | 'sync'): Promise<Read> {
  let out: Read | undefined
  try {
    await testDb.$transaction(async tx => {
      const stamp = `board-follow-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      const kind = (name: string) =>
        tx.eventTemplate.create({ data: { name, key: `${stamp}-${name}`, congregationId } }).then(row => row.id)
      const midweek = await kind('Semaine')
      const weekend = await kind('Week-end')
      const services = (await tx.scheduleTemplate.create({ data: { key: 'services', kind: 'duty', congregationId } }))
        .id
      // The type's duties template already, when a second one comes.
      const held = (await tx.scheduleTemplate.create({ data: { name: 'Accueil', kind: 'duty', congregationId } })).id
      if (via === 'second') {
        await tx.eventKindScheduleTemplate.create({
          data: { eventKindId: midweek, scheduleTemplateId: held, order: 0, congregationId },
        })
      }
      // A programme template the type uses already, when its first duties one comes: another sort, which holds nothing.
      if (via === 'add') {
        const programme = (
          await tx.scheduleTemplate.create({ data: { name: 'Réunion', kind: 'programme', congregationId } })
        ).id
        await tx.eventKindScheduleTemplate.create({
          data: { eventKindId: midweek, scheduleTemplateId: programme, order: 0, congregationId },
        })
      }
      const meeting = async (days: number, sort: 'duty' | 'programme', scheduleTemplateId: number | null) => {
        const day = new Date(Date.now() + days * 86_400_000)
        const eventId = (
          await tx.event.create({
            data: {
              name: 'Réunion',
              startDate: day,
              endDate: day,
              status: 'released',
              templateId: midweek,
              congregationId,
            },
          })
        ).id
        const key = sort === 'duty' ? 'services' : 'programme'
        const scheduleId = (
          await tx.schedule.create({
            data: { eventId, kind: sort, key, status: 'published', scheduleTemplateId, congregationId },
          })
        ).id
        const item = `${sort === 'duty' ? 'Micros' : 'Discours'} ${scheduleTemplateId == null ? 'avant' : 'après'}`
        await tx.item.create({ data: { eventId, scheduleId, name: item, order: 0, congregationId } })
        return eventId
      }
      // Before the link: unnamed schedules, made without a template (with the first template, when a second comes).
      const sort = via === 'sync' ? 'programme' : 'duty'
      await meeting(3, sort, via === 'second' ? held : null)
      const section = await tx.boardSection.create({ data: { name: 'Réunions', congregationId } })
      const document = (
        scheduleNames: string[],
        scheduleKeys: string[],
        weekendToo: boolean,
        scheduleTemplateIds: number[] = [],
      ) =>
        tx.boardDynamicDocumentSettings
          .create({
            data: {
              title: 'Programme',
              dynamicType: DynamicType.Programme,
              sectionId: section.id,
              dynamicConfig: {
                kinds: [
                  { kindId: midweek, scheduleTemplateIds, scheduleNames, scheduleKeys },
                  ...(weekendToo
                    ? [{ kindId: weekend, scheduleTemplateIds: [], scheduleNames: [], scheduleKeys: ['services'] }]
                    : []),
                ],
              },
              congregationId,
            },
          })
          .then(row => row.id)
      const stored = async (id: number) =>
        (await tx.boardDynamicDocumentSettings.findFirstOrThrow({ where: { id } })).dynamicConfig
      const first = await document([], ['services'], true)
      const second = await document(['Visioconférence'], [], false)
      const programmeOnly = await document([], ['programme'], false)
      const holding = await document([], ['services'], false, [services])
      const olderConfig = { templates: [{ templateId: midweek, parts: true, services: true }], groupBy: 'date' }
      const older = (
        await tx.boardDynamicDocumentSettings.create({
          data: {
            title: 'Ancien',
            dynamicType: DynamicType.Programme,
            sectionId: section.id,
            dynamicConfig: olderConfig,
            congregationId,
          },
        })
      ).id
      const olderBefore = await stored(older)
      const shown = async () => {
        const data = await getDynamicDocumentData(db, DynamicType.Programme, null, congregationId, {
          // The document choosing the sort the type comes to suggest.
          dynamicConfig: await stored(sort === 'programme' ? programmeOnly : first),
        })
        if (data?.type !== DynamicType.Programme) throw new Error('not a programme')
        return data.events.flatMap(event => [
          ...event.eventParts.map(part => part.name),
          ...(event.eventServiceParts ?? []).map(service => service.name),
        ])
      }
      const before = await shown()
      let linked: number
      let followed: unknown = null
      if (via !== 'sync') {
        const added = await addKindScheduleTemplate(db, midweek, services, congregationId, actorId)
        followed = added?.ok ? added.boardDocuments.map(id => (id === first ? 'first' : id)) : added
        linked = services
      } else {
        // Its first part: the sync makes the type's programme template, suggested by it.
        await tx.templatePart.create({ data: { templateId: midweek, name: 'Discours', order: 0, congregationId } })
        await syncTemplateScheduleTemplates(db, midweek, congregationId)
        linked = (
          await tx.eventKindScheduleTemplate.findFirstOrThrow({
            where: { eventKindId: midweek },
            select: { scheduleTemplateId: true },
          })
        ).scheduleTemplateId
      }
      // After it: the new meeting's schedule comes from the template linked (the first, when a second comes).
      await meeting(10, sort, via === 'second' ? held : linked)
      const after = await shown()
      const named = (config: unknown) =>
        (config as { kinds: { kindId: number; scheduleTemplateIds: number[] }[] }).kinds.map(each => ({
          ...each,
          kindId: each.kindId === midweek ? 'Semaine' : 'Week-end',
          scheduleTemplateIds: each.scheduleTemplateIds.map(id =>
            id === linked ? 'linked' : id === services ? 'services' : String(id),
          ),
        })) as Kinds
      out = {
        before,
        after,
        first: named(await stored(first)),
        second: named(await stored(second)),
        programmeOnly: named(await stored(programmeOnly)),
        holding: named(await stored(holding)),
        older: [olderBefore, await stored(older)],
        followed,
      }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

const SECOND = [{ kindId: 'Semaine', scheduleTemplateIds: [], scheduleNames: ['Visioconférence'], scheduleKeys: [] }]
const WEEKEND = { kindId: 'Week-end', scheduleTemplateIds: [], scheduleNames: [], scheduleKeys: ['services'] }
const semaine = (scheduleTemplateIds: string[], scheduleKeys: string[]) => [
  { kindId: 'Semaine', scheduleTemplateIds, scheduleNames: [], scheduleKeys },
]

describe('a type coming to suggest a schedule template', () => {
  it('adds its first duties template to the documents choosing the type’s unnamed duties, keeping the key', async () => {
    const read_ = await read('add')
    expect(read_).toEqual({
      before: ['Micros avant'],
      after: ['Micros avant', 'Micros après'],
      first: [...semaine(['linked'], ['services']), WEEKEND],
      second: SECOND,
      programmeOnly: semaine([], ['programme']),
      holding: semaine(['linked'], ['services']),
      older: [read_.older[0], read_.older[0]],
      followed: ['first'],
    })
  })

  it('adds the programme template the type’s first parts make, to the documents choosing its unnamed programme', async () => {
    const read_ = await read('sync')
    expect(read_).toEqual({
      before: ['Discours avant'],
      after: ['Discours avant', 'Discours après'],
      first: [...semaine([], ['services']), WEEKEND],
      second: SECOND,
      programmeOnly: semaine(['linked'], ['programme']),
      holding: semaine(['services'], ['services']),
      older: [read_.older[0], read_.older[0]],
      followed: null,
    })
  })

  it('leaves the documents alone at a second template of a sort: no key ever chose its schedules', async () => {
    const read_ = await read('second')
    expect(read_).toEqual({
      before: [],
      after: [],
      first: [...semaine([], ['services']), WEEKEND],
      second: SECOND,
      programmeOnly: semaine([], ['programme']),
      holding: semaine(['linked'], ['services']),
      older: [read_.older[0], read_.older[0]],
      followed: [],
    })
  })
})
