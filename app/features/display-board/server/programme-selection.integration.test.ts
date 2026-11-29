import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// A programme document chooses its schedules (6c, user 2026-11-29): for each event type, those of its schedule
// templates by template, and those added by hand to some meetings by their name; each meeting shows the chosen schedules
// it has published, one meeting after the other. Two published meetings of one type:
//  - the first holds the programme « Réunion » (template), the duties « Sono » (template, renamed « Sono du jeudi » for
//    this meeting) and « Visioconférence » (added by hand);
//  - the second holds « Sono » only.
// In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { getDynamicDocumentData } = await import('./dynamic-documents.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

/** What a document shows: each meeting by name, with its parts and its services. */
type Shown = { meeting: string; parts: string[]; services: string[] }[]

interface Read {
  programmeOnly: Shown
  dutiesByTemplateAndName: Shown
  aNameNoMeetingHas: Shown
  groupBy: string | null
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
      const meeting = async (name: string, days: number) => {
        const day = new Date(Date.now() + days * 86_400_000)
        return (
          await tx.event.create({
            data: { name, startDate: day, endDate: day, status: 'released', templateId: kindId, congregationId },
          })
        ).id
      }
      const first = await meeting('Jeudi 3', 3)
      const second = await meeting('Jeudi 10', 10)
      const schedule = (
        eventId: number,
        kind: string,
        scheduleTemplateId: number | null,
        name: string | null,
        order: number,
      ) =>
        tx.schedule
          .create({
            data: {
              eventId,
              kind,
              order,
              status: 'published',
              name,
              // An unnamed schedule reads by its key, as the app writes it.
              key: name == null ? (kind === 'programme' ? 'programme' : 'services') : null,
              scheduleTemplateId,
              congregationId,
            },
          })
          .then(row => row.id)
      const item = (eventId: number, scheduleId: number, name: string) =>
        tx.item.create({ data: { eventId, scheduleId, name, order: 0, congregationId } })
      await item(first, await schedule(first, 'programme', programme, null, 0), 'Discours')
      await item(first, await schedule(first, 'duty', sono, 'Sono du jeudi', 1), 'Micros')
      await item(first, await schedule(first, 'duty', null, 'Visioconférence', 2), 'Hôte')
      await item(second, await schedule(second, 'duty', sono, null, 1), 'Estrade')

      const shown = async (dynamicConfig: unknown): Promise<Shown> => {
        const data = await getDynamicDocumentData(db, DynamicType.Programme, null, congregationId, { dynamicConfig })
        if (data?.type !== DynamicType.Programme) throw new Error('not a programme')
        return data.events.map(event => ({
          meeting: event.name,
          parts: event.eventParts.map(part => part.name),
          services: (event.eventServiceParts ?? []).map(service => service.name),
        }))
      }
      const choose = (scheduleTemplateIds: number[], scheduleNames: string[]) => ({
        kinds: [{ kindId, scheduleTemplateIds, scheduleNames }],
      })
      const data = await getDynamicDocumentData(db, DynamicType.Programme, null, congregationId, {
        dynamicConfig: choose([programme], []),
      })
      out = {
        programmeOnly: await shown(choose([programme], [])),
        dutiesByTemplateAndName: await shown(choose([sono], ['Visioconférence'])),
        aNameNoMeetingHas: await shown(choose([], ['Nettoyage'])),
        groupBy: data?.type === DynamicType.Programme ? (data.config?.groupBy ?? null) : null,
      }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

describe('a programme document that chooses its schedules', () => {
  it('shows a meeting with the chosen schedules it holds, and leaves out one that holds none', async () => {
    const { programmeOnly, aNameNoMeetingHas } = await read()
    expect(programmeOnly).toEqual([{ meeting: 'Jeudi 3', parts: ['Discours'], services: [] }])
    expect(aNameNoMeetingHas).toEqual([])
  })

  it('finds a template’s schedule whatever a meeting renamed it, and one added by hand by its name', async () => {
    expect((await read()).dutiesByTemplateAndName).toEqual([
      { meeting: 'Jeudi 3', parts: [], services: ['Micros', 'Hôte'] },
      { meeting: 'Jeudi 10', parts: [], services: ['Estrade'] },
    ])
  })

  it('lists one meeting after the other, by date', async () => {
    expect((await read()).groupBy).toBe('date')
  })
})
