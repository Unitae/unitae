import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// A schedule template linked to a type, first of its sort or not, adds its schedule to the type's new events (user,
// 2026-11-29: they add up, never replace; whoever answers for it removes what they don't want). So every board document
// showing the type gains the template and shows it too; its manager unticks it to hide it. Its keys, names and other
// templates stay. A type « Semaine » shown by: a first document choosing it by the « services » key (with a type
// « Week-end » too, untouched), a second by a name only, a third by the « programme » key only, a fourth already
// holding the template; a fifth showing « Week-end » only and an older document, both untouched. In a congregation of
// its own, rolled back.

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
  notShowing: Kinds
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
      // A programme template the type uses already, when its first duties one comes.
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
      // Before the link: a schedule made without a template, or the first duties template's when a second comes.
      const sort = via === 'sync' ? 'programme' : 'duty'
      await meeting(3, sort, via === 'second' ? held : null)
      const section = await tx.boardSection.create({ data: { name: 'Réunions', congregationId } })
      const document = (
        scheduleNames: string[],
        scheduleKeys: string[],
        weekendToo: boolean,
        scheduleTemplateIds: number[] = [],
        midweekToo = true,
      ) =>
        tx.boardDynamicDocumentSettings
          .create({
            data: {
              title: 'Programme',
              dynamicType: DynamicType.Programme,
              sectionId: section.id,
              dynamicConfig: {
                kinds: [
                  ...(midweekToo ? [{ kindId: midweek, scheduleTemplateIds, scheduleNames, scheduleKeys }] : []),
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
      const notShowing = await document([], [], true, [], false)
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
        const names = new Map([
          [first, 'first'],
          [second, 'second'],
          [programmeOnly, 'programmeOnly'],
          [holding, 'holding'],
          [notShowing, 'notShowing'],
          [older, 'older'],
        ])
        followed = added?.ok ? added.boardDocuments.map(id => names.get(id) ?? id) : added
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
      // After it: the new meeting holds the linked template's schedule.
      await meeting(10, sort, linked)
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
        notShowing: named(await stored(notShowing)),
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

const WEEKEND = { kindId: 'Week-end', scheduleTemplateIds: [], scheduleNames: [], scheduleKeys: ['services'] }
const semaine = (scheduleTemplateIds: string[], scheduleKeys: string[], scheduleNames: string[] = []) => [
  { kindId: 'Semaine', scheduleTemplateIds, scheduleNames, scheduleKeys },
]
/** Every document showing « Semaine » gains the template; the one already holding it, and the others, stay. */
const FOLLOWED = {
  first: [...semaine(['linked'], ['services']), WEEKEND],
  second: semaine(['linked'], [], ['Visioconférence']),
  programmeOnly: semaine(['linked'], ['programme']),
  holding: semaine(['linked'], ['services']),
  notShowing: [WEEKEND],
}

describe('a schedule template linked to a type', () => {
  it('a first duties template: every document showing the type gains it, whatever it chose', async () => {
    const read_ = await read('add')
    expect(read_).toEqual({
      before: ['Micros avant'],
      after: ['Micros avant', 'Micros après'],
      ...FOLLOWED,
      older: [read_.older[0], read_.older[0]],
      followed: ['first', 'second', 'programmeOnly'],
    })
  })

  it('a second duties template: the same, beside the first', async () => {
    const read_ = await read('second')
    expect(read_).toEqual({
      before: [],
      after: ['Micros après'],
      ...FOLLOWED,
      older: [read_.older[0], read_.older[0]],
      followed: ['first', 'second', 'programmeOnly'],
    })
  })

  it('the programme template its first parts make: the same', async () => {
    const read_ = await read('sync')
    expect(read_).toEqual({
      before: ['Discours avant'],
      after: ['Discours avant', 'Discours après'],
      ...FOLLOWED,
      // It held the duties template, not this one.
      holding: semaine(['services', 'linked'], ['services']),
      older: [read_.older[0], read_.older[0]],
      followed: null,
    })
  })
})
