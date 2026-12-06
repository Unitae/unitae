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
// holding the template, a fifth choosing another template only; a sixth showing « Week-end » only and an older
// document, both untouched. A template unticked after it was followed stays unticked when the type syncs again. In a
// congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { getDynamicDocumentData } = await import('./dynamic-documents.server')
const { addKindScheduleTemplate, ensureKindScheduleTemplate } = await import('~/features/events/index.server')
const { ScheduleKind } = await import('~/features/events/model/schedule.type')

class Rollback extends Error {}

/** A part of the type's programme, filed in its first programme template (made by the first part, as a writer makes it). */
async function partOf(db: TransactionClient, kindId: number, congregationId: number, name: string, order: number) {
  const scheduleTemplateId = await ensureKindScheduleTemplate(db, kindId, congregationId, ScheduleKind.Programme)
  await db.templateItem.create({
    data: { name, order, scheduleTemplateId: scheduleTemplateId as number, congregationId },
  })
}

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
  templateOnly: Kinds
  /** The older document's configuration, as stored before and after. */
  older: [unknown, unknown]
  /** What the add returned of the documents it moved. */
  followed: unknown
}

/**
 * The link: « Utiliser » on the type's page, with the documents it returned by name; or the type's first part, its sync
 * making the programme template (then, for `resync`, the template unticked from one document and the type synced again).
 */
async function link(
  db: TransactionClient,
  via: 'add' | 'second' | 'sync' | 'resync',
  ids: {
    kindId: number
    services: number
    unticking: number
    names: Map<number, string>
    congregationId: number
    actorId: number
  },
): Promise<{ linked: number; followed: unknown }> {
  const { kindId, congregationId } = ids
  if (via === 'add' || via === 'second') {
    const added = await addKindScheduleTemplate(db, kindId, ids.services, congregationId, ids.actorId)
    return {
      linked: ids.services,
      followed: added?.ok ? added.boardDocuments.map(id => ids.names.get(id) ?? id) : added,
    }
  }
  await partOf(db, kindId, congregationId, 'Discours', 0)
  const { scheduleTemplateId: linked } = await db.eventKindScheduleTemplate.findFirstOrThrow({
    where: { eventKindId: kindId },
    select: { scheduleTemplateId: true },
  })
  if (via === 'resync') await untickThenSync(db, { document: ids.unticking, linked, kindId, congregationId })
  return { linked, followed: null }
}

/** A stored configuration with its ids as words: the type « Semaine » or « Week-end », its templates by role. */
function labelled(config: unknown, midweek: number, templates: Map<number, string>): Kinds {
  return (config as { kinds: { kindId: number; scheduleTemplateIds: number[] }[] }).kinds.map(each => ({
    ...each,
    kindId: each.kindId === midweek ? 'Semaine' : 'Week-end',
    scheduleTemplateIds: each.scheduleTemplateIds.map(id => templates.get(id) ?? String(id)),
  })) as Kinds
}

/** Its manager unticks the template from one document; another part and another sync of the type later. */
async function untickThenSync(
  db: TransactionClient,
  {
    document,
    linked,
    kindId,
    congregationId,
  }: { document: number; linked: number; kindId: number; congregationId: number },
) {
  const { dynamicConfig } = await db.boardDynamicDocumentSettings.findFirstOrThrow({ where: { id: document } })
  const config = dynamicConfig as { kinds: { scheduleTemplateIds: number[] }[] }
  const kinds = config.kinds.map(each => ({
    ...each,
    scheduleTemplateIds: each.scheduleTemplateIds.filter(id => id !== linked),
  }))
  await db.boardDynamicDocumentSettings.update({
    where: { id_congregationId: { id: document, congregationId } },
    data: { dynamicConfig: { kinds } },
  })
  await partOf(db, kindId, congregationId, 'Prière', 1)
}

/**
 * `via`: « Utiliser » a duties template on the type's page, a second one when it uses one already, or the type's first
 * parts making its programme template.
 */
async function read(via: 'add' | 'second' | 'sync' | 'resync'): Promise<Read> {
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
      const syncing = via === 'sync' || via === 'resync'
      const sort = syncing ? 'programme' : 'duty'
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
      const templateOnly = await document([], [], false, [held])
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
        const data = await getDynamicDocumentData(
          db,
          DynamicType.Programme,
          null,
          congregationId,
          { prepares: true },
          {
            dynamicConfig: await stored(sort === 'programme' ? programmeOnly : first),
          },
        )
        if (data?.type !== DynamicType.Programme) throw new Error('not a programme')
        return data.events.flatMap(event => [
          ...event.eventParts.map(part => part.name),
          ...(event.eventServiceParts ?? []).map(service => service.name),
        ])
      }
      const before = await shown()
      const names = new Map([
        [first, 'first'],
        [second, 'second'],
        [programmeOnly, 'programmeOnly'],
        [holding, 'holding'],
        [notShowing, 'notShowing'],
        [templateOnly, 'templateOnly'],
        [older, 'older'],
      ])
      const { linked, followed } = await link(db, via, {
        kindId: midweek,
        services,
        unticking: programmeOnly,
        names,
        congregationId,
        actorId,
      })
      // After it: the new meeting holds the linked template's schedule.
      await meeting(10, sort, linked)
      const after = await shown()
      const named = (config: unknown) =>
        labelled(
          config,
          midweek,
          new Map([
            [held, 'held'],
            [services, 'services'],
            [linked, 'linked'],
          ]),
        )
      out = {
        before,
        after,
        first: named(await stored(first)),
        second: named(await stored(second)),
        programmeOnly: named(await stored(programmeOnly)),
        holding: named(await stored(holding)),
        notShowing: named(await stored(notShowing)),
        templateOnly: named(await stored(templateOnly)),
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
  // It chose no key nor name, only another template of the type.
  templateOnly: semaine(['held', 'linked'], []),
}

describe('a schedule template linked to a type', () => {
  it('a first duties template: every document showing the type gains it, whatever it chose', async () => {
    const read_ = await read('add')
    expect(read_).toEqual({
      before: ['Micros avant'],
      after: ['Micros avant', 'Micros après'],
      ...FOLLOWED,
      older: [read_.older[0], read_.older[0]],
      followed: ['first', 'second', 'programmeOnly', 'templateOnly'],
    })
  })

  it('a second duties template: the same, beside the first', async () => {
    const read_ = await read('second')
    expect(read_).toEqual({
      before: [],
      after: ['Micros après'],
      ...FOLLOWED,
      older: [read_.older[0], read_.older[0]],
      followed: ['first', 'second', 'programmeOnly', 'templateOnly'],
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

  it('leaves a template unticked after it was followed: a later sync of the type adds it back nowhere', async () => {
    const read_ = await read('resync')
    expect(read_).toEqual({
      before: ['Discours avant'],
      after: ['Discours avant'],
      ...FOLLOWED,
      programmeOnly: semaine([], ['programme']),
      holding: semaine(['services', 'linked'], ['services']),
      older: [read_.older[0], read_.older[0]],
      followed: null,
    })
  })
})
