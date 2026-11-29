import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// A schedule template deleted while a board document chose it (user, 2026-11-29: keep showing them): its meetings'
// schedules stay, with no template, and the document goes on showing them, now by their name, or by their key when
// unnamed. A type whose meetings hold « Services » (unnamed, key) and « Sono du jeudi » (a name given on one meeting),
// both from the template « Services », and a document choosing that template. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { getDynamicDocumentData } = await import('./dynamic-documents.server')
const { deleteScheduleTemplate } = await import('~/features/events/index.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Read {
  before: string[]
  after: string[]
  config: unknown
}

async function read(): Promise<Read> {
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
      const kindId = (await tx.eventTemplate.create({ data: { name: 'Semaine', key: stamp, congregationId } })).id
      const services = (await tx.scheduleTemplate.create({ data: { key: 'services', kind: 'duty', congregationId } }))
        .id
      const meeting = async (days: number, name: string | null, key: string | null, item: string) => {
        const day = new Date(Date.now() + days * 86_400_000)
        const eventId = (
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
      await meeting(10, 'Sono du jeudi', null, 'Estrade')
      const section = await tx.boardSection.create({ data: { name: 'Réunions', congregationId } })
      const document = await tx.boardDynamicDocumentSettings.create({
        data: {
          title: 'Services',
          dynamicType: DynamicType.Programme,
          sectionId: section.id,
          dynamicConfig: { kinds: [{ kindId, scheduleTemplateIds: [services], scheduleNames: [], scheduleKeys: [] }] },
          congregationId,
        },
      })
      const shown = async () => {
        const settings = await tx.boardDynamicDocumentSettings.findFirstOrThrow({ where: { id: document.id } })
        const data = await getDynamicDocumentData(db, DynamicType.Programme, null, congregationId, {
          dynamicConfig: settings.dynamicConfig,
        })
        if (data?.type !== DynamicType.Programme) throw new Error('not a programme')
        return data.events.flatMap(event => (event.eventServiceParts ?? []).map(service => service.name))
      }
      const before = await shown()
      await deleteScheduleTemplate(db, services, congregationId, actorId)
      const after = await shown()
      const config = (await tx.boardDynamicDocumentSettings.findFirstOrThrow({ where: { id: document.id } }))
        .dynamicConfig
      out = {
        before,
        after,
        config: {
          ...(config as object),
          kinds: (config as { kinds: object[] }).kinds.map(kind => ({ ...kind, kindId: 'kind' })),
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

describe('a schedule template deleted while a document chose it', () => {
  it('leaves the document showing its schedules, now chosen by name, or by key when unnamed', async () => {
    expect(await read()).toEqual({
      before: ['Micros', 'Estrade'],
      after: ['Micros', 'Estrade'],
      config: {
        kinds: [
          { kindId: 'kind', scheduleTemplateIds: [], scheduleNames: ['Sono du jeudi'], scheduleKeys: ['services'] },
        ],
      },
    })
  })
})
