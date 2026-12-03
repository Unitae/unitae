import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { heldDuties } from '~/tests/fixtures/duty-holders'

// The programme document names the group or the text that holds a service (spec D13, D61), as it names a person. In a
// congregation of its own, rolled back.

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

it('names a service’s group and text, and nothing more for a person’s or an open one', async () => {
  let read: unknown
  try {
    await testDb.$transaction(async tx => {
      const stamp = `board-holders-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const f = await heldDuties(tx, congregationId)
      const data = await getDynamicDocumentData(
        tx as unknown as TransactionClient,
        DynamicType.Programme,
        f.kindKey,
        congregationId,
        { prepares: true },
        { showServices: true },
      )
      if (data?.type !== DynamicType.Programme) throw new Error('not a programme')
      read = data.events[0]?.eventServiceParts?.map(service => ({
        name: service.name,
        assignee: service.assignee?.firstname ?? null,
        ...('holder' in service && { holder: service.holder }),
      }))
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  expect(read).toEqual([
    { name: 'Confluence', assignee: null, holder: { kind: 'group', id: expect.any(Number), name: 'Groupe Nord' } },
    { name: 'Marché', assignee: null, holder: { kind: 'text', text: 'Assemblée de Vénissieux' } },
    { name: 'Gare', assignee: 'Nathan' },
    { name: 'Bellecour', assignee: null },
  ])
})
