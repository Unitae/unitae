import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// Schedule templates deleted while a board document chose them (user, 2026-11-29: keep showing them), one by
// « Supprimer le modèle », or with the only type suggesting them: their meetings' schedules stay, with no template, and
// the document goes on showing them, now by their name — as stored, however long (a copy's « (copie) ») — or by their
// key when unnamed. A type « Semaine » whose meetings hold « Services » (unnamed, key) and a schedule named past what a
// person may type, both from the template « Services »; another type « Week-end » the document also lists, untouched.
// In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { getDynamicDocumentData } = await import('./dynamic-documents.server')
const { deleteScheduleTemplate, deleteTemplate } = await import('~/features/events/index.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

/** A name longer than a person may type (80), as a copy of an 80-character template gets with « (copie) ». */
const LONG = `${'Sono et vidéo '.repeat(6).slice(0, 80)} (copie)`

interface Read {
  before: string[]
  after: string[]
  /** What the document chooses afterwards: the type that chose the template, then the other one. */
  kinds: unknown[]
  /** What « Supprimer le modèle »'s audit recorded of the documents it moved (written in its transaction). */
  audited: unknown
}

/** `via`: the template deleted on its own, or with the only type suggesting it. */
async function read(via: 'template' | 'type'): Promise<Read> {
  let out: Read | undefined
  try {
    await testDb.$transaction(async tx => {
      const stamp = `board-rehome-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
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
      // The type whose deletion takes the template with it: the only one suggesting it.
      const suggesting = await kind('Ancien type')
      const services = (await tx.scheduleTemplate.create({ data: { key: 'services', kind: 'duty', congregationId } }))
        .id
      const other = (await tx.scheduleTemplate.create({ data: { name: 'Accueil', kind: 'duty', congregationId } })).id
      await tx.eventKindScheduleTemplate.create({
        data: { eventKindId: suggesting, scheduleTemplateId: services, order: 0, congregationId },
      })
      const meeting = async (days: number, name: string | null, key: string | null, item: string) => {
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
        const scheduleId = (
          await tx.schedule.create({
            data: {
              eventId,
              kind: 'duty',
              name,
              key,
              status: 'published',
              scheduleTemplateId: services,
              congregationId,
            },
          })
        ).id
        await tx.item.create({ data: { eventId, scheduleId, name: item, order: 0, congregationId } })
      }
      await meeting(3, null, 'services', 'Micros')
      await meeting(10, LONG, null, 'Estrade')
      const section = await tx.boardSection.create({ data: { name: 'Réunions', congregationId } })
      const document = await tx.boardDynamicDocumentSettings.create({
        data: {
          title: 'Services',
          dynamicType: DynamicType.Programme,
          sectionId: section.id,
          dynamicConfig: {
            kinds: [
              { kindId: midweek, scheduleTemplateIds: [services], scheduleNames: [], scheduleKeys: [] },
              { kindId: weekend, scheduleTemplateIds: [other], scheduleNames: ['Nettoyage'], scheduleKeys: [] },
            ],
          },
          congregationId,
        },
      })
      const stored = async () =>
        (await tx.boardDynamicDocumentSettings.findFirstOrThrow({ where: { id: document.id } })).dynamicConfig
      const shown = async () => {
        const data = await getDynamicDocumentData(
          db,
          DynamicType.Programme,
          null,
          congregationId,
          { prepares: true },
          {
            dynamicConfig: await stored(),
          },
        )
        if (data?.type !== DynamicType.Programme) throw new Error('not a programme')
        return data.events.flatMap(event => (event.eventServiceParts ?? []).map(service => service.name))
      }
      const before = await shown()
      if (via === 'template') await deleteScheduleTemplate(db, services, congregationId, actorId)
      else await deleteTemplate(db, suggesting, { congregationId, actorId, timeZone: 'Europe/Paris', now: new Date() })
      const after = await shown()
      // A type's deletion audits after its transaction (audit()): only the template's is read here.
      const audit =
        via === 'template'
          ? await tx.auditLog.findFirst({
              where: { congregationId, action: 'schedule_template.deleted' },
              orderBy: { id: 'desc' },
              select: { metadata: true },
            })
          : null
      const metadata = audit?.metadata == null ? {} : JSON.parse(audit.metadata)
      const name = (id: number) => (id === midweek ? 'Semaine' : id === weekend ? 'Week-end' : String(id))
      out = {
        before,
        after,
        kinds: ((await stored()) as { kinds: { kindId: number; scheduleTemplateIds: number[] }[] }).kinds.map(each => ({
          ...each,
          kindId: name(each.kindId),
          scheduleTemplateIds: each.scheduleTemplateIds.map(id => (id === other ? 'Accueil' : id)),
        })),
        audited: (metadata.boardDocuments ?? []).map((each: { id: number }) => ({
          ...each,
          id: each.id === document.id ? 'document' : each.id,
        })),
      }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

const EXPECTED = {
  before: ['Micros', 'Estrade'],
  after: ['Micros', 'Estrade'],
  kinds: [
    { kindId: 'Semaine', scheduleTemplateIds: [], scheduleNames: [LONG], scheduleKeys: ['services'] },
    { kindId: 'Week-end', scheduleTemplateIds: ['Accueil'], scheduleNames: ['Nettoyage'], scheduleKeys: [] },
  ],
  audited: [{ id: 'document', names: [LONG], keys: ['services'] }],
}

describe('schedule templates deleted while a document chose them', () => {
  it('leave the document showing their schedules by name (however long) or key, its other type untouched', async () => {
    expect(await read('template')).toEqual(EXPECTED)
  })

  it('do the same when they go with the only type suggesting them', async () => {
    expect(await read('type')).toEqual({ ...EXPECTED, audited: [] })
  })
})
