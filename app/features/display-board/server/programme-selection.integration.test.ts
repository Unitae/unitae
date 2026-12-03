import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// A programme document chooses its schedules (6c, user 2026-11-29): for each event type, those of its schedule
// templates by template, those made without one by their name, or by their key when unnamed; each meeting shows the
// chosen schedules it has published, one meeting after the other. Its preview and the links to it follow the same choice.
// Three published meetings of one type:
//  - in 1 day, the programme only, made without a template and unnamed (key « programme », as an « Autre évènement »'s);
//  - in 3 days, the programme « Réunion » (template), the duties « Sono » (template, renamed « Sono du jeudi » for this
//    meeting) and « Visioconférence » (added by hand);
//  - in 10 days, « Sono » only.
// In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { getContentVersion, getDynamicDocumentData, getDynamicPreview } = await import('./dynamic-documents.server')
const { resolveProgrammeLink } = await import('./event-link.server')
const { kindsShowingProgramme } = await import('./programme-schedules.server')
const { parseProgrammeDynamicConfig } = await import('~/features/display-board/schemas/dynamic-config.schema')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

/** What a document shows: each meeting by name, with its parts and its services. */
type Shown = { meeting: string; parts: string[]; services: string[] }[]

interface Read {
  programmeByTemplate: Shown
  dutiesByTemplateAndName: Shown
  programmeByKey: Shown
  aNameMatchesNoTemplate: Shown
  olderNarrowedKeepsItsParts: Shown
  groupBy: string | null
  previews: { programme: string | null; visio: string | null; byTemplate: string | null }
  /** The types a document shows the programme of (its attendance line): a services one, by key, by template. */
  programmeKinds: { services: number[]; byKey: number[]; byTemplate: number[]; kindId: number }
  links: { forTheDuty: string; forTheMeeting: string; programmeDocument: number; servicesDocument: number }
  /** A « Visioconférence » document's version: whether it moved with an item it doesn't show, then with one it does. */
  version: { otherItem: boolean; itsItem: boolean }
}

async function read(): Promise<Read> {
  let out: Read | undefined
  try {
    await testDb.$transaction(async tx => {
      const stamp = `board-selection-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const kindId = (await tx.eventTemplate.create({ data: { name: 'Semaine', key: stamp, congregationId } })).id
      const template = (name: string, kind: string) =>
        tx.scheduleTemplate.create({ data: { name, kind, congregationId } }).then(row => row.id)
      const programme = await template('Réunion', 'programme')
      const sono = await template('Sono', 'duty')
      const days = (n: number) => new Date(Date.now() + n * 86_400_000)
      const meeting = async (name: string, n: number) =>
        (
          await tx.event.create({
            data: {
              name,
              startDate: days(n),
              endDate: days(n),
              status: 'released',
              templateId: kindId,
              congregationId,
            },
          })
        ).id
      const schedule = (
        eventId: number,
        kind: string,
        scheduleTemplateId: number | null,
        label: { name: string } | { key: string },
        order: number,
      ) =>
        tx.schedule
          .create({
            data: { eventId, kind, order, status: 'published', ...label, scheduleTemplateId, congregationId },
          })
          .then(row => row.id)
      const item = (eventId: number, scheduleId: number, name: string) =>
        tx.item.create({ data: { eventId, scheduleId, name, order: 0, congregationId } }).then(row => row.id)
      const soon = await meeting('Lundi 1', 1)
      const first = await meeting('Jeudi 3', 3)
      const second = await meeting('Jeudi 10', 10)
      await item(soon, await schedule(soon, 'programme', null, { key: 'programme' }, 0), 'Accueil')
      await item(first, await schedule(first, 'programme', programme, { name: 'Réunion' }, 0), 'Discours')
      const micros = await item(first, await schedule(first, 'duty', sono, { name: 'Sono du jeudi' }, 1), 'Micros')
      const host = await item(first, await schedule(first, 'duty', null, { name: 'Visioconférence' }, 2), 'Hôte')
      const stage = await item(second, await schedule(second, 'duty', sono, { name: 'Sono' }, 1), 'Estrade')

      const shown = async (dynamicConfig: unknown): Promise<Shown> => {
        const data = await getDynamicDocumentData(
          db,
          DynamicType.Programme,
          null,
          congregationId,
          { prepares: true },
          { dynamicConfig },
        )
        if (data?.type !== DynamicType.Programme) throw new Error('not a programme')
        return data.events.map(event => ({
          meeting: event.name,
          parts: event.eventParts.map(part => part.name),
          services: (event.eventServiceParts ?? []).map(service => service.name),
        }))
      }
      const choose = (scheduleTemplateIds: number[], scheduleNames: string[], scheduleKeys: string[] = []) => ({
        kinds: [{ kindId, scheduleTemplateIds, scheduleNames, scheduleKeys }],
      })
      const kindsShown = (raw: unknown) => {
        const config = parseProgrammeDynamicConfig(raw)
        if (config == null) throw new Error('unreadable')
        return kindsShowingProgramme(db, config, congregationId)
      }
      const preview = (dynamicConfig: unknown) =>
        getDynamicPreview(db, DynamicType.Programme, null, congregationId, { prepares: true }, dynamicConfig)
      const data = await getDynamicDocumentData(
        db,
        DynamicType.Programme,
        null,
        congregationId,
        { prepares: true },
        {
          dynamicConfig: choose([programme], []),
        },
      )
      // Two documents of the type, the programme's first: a notice for a duty belongs on the services one.
      const section = await tx.boardSection.create({ data: { name: 'Réunions', congregationId } })
      const document = (title: string, dynamicConfig: object) =>
        tx.boardDynamicDocumentSettings
          .create({
            data: { title, dynamicType: DynamicType.Programme, sectionId: section.id, dynamicConfig, congregationId },
          })
          .then(row => row.id)
      const visioOnly = choose([], ['Visioconférence'])
      const versionAfter = async (itemId: number, minutes: number) => {
        const at = new Date(Date.now() + minutes * 60_000)
        await tx.item.update({ where: { id: itemId }, data: { updatedAt: at } })
        const version = await getContentVersion(
          db,
          DynamicType.Programme,
          null,
          congregationId,
          { prepares: true },
          visioOnly,
        )
        return version?.getTime() === at.getTime()
      }
      const version = { otherItem: await versionAfter(stage, 5), itsItem: await versionAfter(host, 10) }
      const programmeDocument = await document('Programme', choose([programme], []))
      const servicesDocument = await document('Services', choose([sono], ['Visioconférence']))
      out = {
        programmeByTemplate: await shown(choose([programme], [])),
        dutiesByTemplateAndName: await shown(choose([sono], ['Visioconférence'])),
        programmeByKey: await shown(choose([], [], ['programme'])),
        aNameMatchesNoTemplate: await shown(choose([], ['Sono'])),
        olderNarrowedKeepsItsParts: await shown({
          templates: [{ templateId: kindId, parts: true, services: true, dutyTemplates: [] }],
          groupBy: 'date',
        }),
        groupBy: data?.type === DynamicType.Programme ? (data.config?.groupBy ?? null) : null,
        previews: {
          programme: await preview(choose([], [], ['programme'])),
          visio: await preview(choose([], ['Visioconférence'])),
          // The type's next meeting (in 1 day) holds no « Réunion »: only the template filter gives the one in 3 days.
          byTemplate: await preview(choose([programme], [])),
        },
        programmeKinds: {
          services: await kindsShown(choose([sono], ['Visioconférence'])),
          byKey: await kindsShown(choose([], [], ['programme'])),
          byTemplate: await kindsShown(choose([programme], [])),
          kindId,
        },
        version,
        links: {
          forTheDuty: await resolveProgrammeLink(db, { id: first, templateId: kindId }, congregationId, micros),
          forTheMeeting: await resolveProgrammeLink(db, { id: first, templateId: kindId }, congregationId),
          programmeDocument,
          servicesDocument,
        },
      }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

const dayLabel = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString('fr', { day: 'numeric', month: 'short' })

describe('a programme document that chooses its schedules', () => {
  it('reads « mis à jour » when what it shows changes, not when another schedule of its type does', async () => {
    expect((await read()).version).toEqual({ otherItem: false, itsItem: true })
  })

  it('shows a meeting with the chosen schedules it holds, and leaves out one that holds none', async () => {
    expect((await read()).programmeByTemplate).toEqual([{ meeting: 'Jeudi 3', parts: ['Discours'], services: [] }])
  })

  it('finds a template’s schedule whatever a meeting renamed it, and one added by hand by its name', async () => {
    expect((await read()).dutiesByTemplateAndName).toEqual([
      { meeting: 'Jeudi 3', parts: [], services: ['Micros', 'Hôte'] },
      { meeting: 'Jeudi 10', parts: [], services: ['Estrade'] },
    ])
  })

  it('finds a schedule with neither template nor name by its key', async () => {
    expect((await read()).programmeByKey).toEqual([{ meeting: 'Lundi 1', parts: ['Accueil'], services: [] }])
  })

  it('never takes a template’s schedule for one chosen by its name', async () => {
    expect((await read()).aNameMatchesNoTemplate).toEqual([])
  })

  it('leaves an older document narrowed to no duties template with its parts and its schedules made without one', async () => {
    // The meeting left with nothing stays in its data: the sheet leaves it out (#689), as before 6c.
    expect((await read()).olderNarrowedKeepsItsParts).toEqual([
      { meeting: 'Lundi 1', parts: ['Accueil'], services: [] },
      { meeting: 'Jeudi 3', parts: ['Discours'], services: ['Hôte'] },
      { meeting: 'Jeudi 10', parts: [], services: [] },
    ])
  })

  it('lists one meeting after the other, by date', async () => {
    expect((await read()).groupBy).toBe('date')
  })

  it('previews the next meeting it lists, not the type’s next one', async () => {
    const { previews } = await read()
    expect(previews).toEqual({
      programme: `Prochain : ${dayLabel(1)}`,
      visio: `Prochain : ${dayLabel(3)}`,
      byTemplate: `Prochain : ${dayLabel(3)}`,
    })
  })

  it('gives its attendance line the types whose programme it shows, none for a services document', async () => {
    const { programmeKinds } = await read()
    const { kindId } = programmeKinds
    expect(programmeKinds).toEqual({ services: [], byKey: [kindId], byTemplate: [kindId], kindId })
  })

  // Both documents list one type: a meeting with no item to place goes to the first of them (the id breaks the tie).
  it('links a notice to the document listing its schedule, and a meeting to the first document listing it', async () => {
    const { links } = await read()
    expect(links.forTheDuty).toContain(`/board/dynamic/${links.servicesDocument}/viewer`)
    expect(links.forTheMeeting).toContain(`/board/dynamic/${links.programmeDocument}/viewer`)
  })
})
