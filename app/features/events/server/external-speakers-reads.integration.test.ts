import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// The speakers and their congregations as their pages read them. Against the database, in a congregation of its own,
// rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { activeExternalSpeaker, speakerCongregationNamed, speakerListFileOf } = await import(
  './external-speakers.queries'
)

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation(run: (tx: TransactionClient, congregationId: number) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `speaker-reads-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await run(tx as unknown as TransactionClient, congregationId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('external speaker reads', () => {
  it('give a speaker with the name of his congregation, but not an anonymised one', async () => {
    await inCongregation(async (tx, congregationId) => {
      const from = await tx.speakerCongregation.create({
        data: { name: 'Bagnolet', nameNormalized: 'bagnolet', congregationId },
      })
      const speaker = await tx.externalSpeaker.create({
        data: { name: 'Paul Visite', congregationId, speakerCongregationId: from.id },
      })
      expect(await activeExternalSpeaker(tx, speaker.id, congregationId)).toMatchObject({
        id: speaker.id,
        speakerCongregation: { name: 'Bagnolet' },
      })
      await tx.externalSpeaker.updateMany({
        where: { id: speaker.id, congregationId },
        data: { anonymizedAt: new Date() },
      })
      expect(await activeExternalSpeaker(tx, speaker.id, congregationId)).toBeNull()
    })
  })

  it('name a speakers’ congregation and its list only within the congregation', async () => {
    await inCongregation(async (tx, congregationId) => {
      const from = await tx.speakerCongregation.create({
        data: {
          name: 'Bagnolet',
          nameNormalized: 'bagnolet',
          congregationId,
          listFileKey: 'lists/x.pdf',
          listFileName: 'liste.pdf',
        },
      })
      expect(await speakerCongregationNamed(tx, from.id, congregationId)).toEqual({ name: 'Bagnolet' })
      expect(await speakerListFileOf(tx, from.id, congregationId)).toEqual({
        listFileKey: 'lists/x.pdf',
        listFileName: 'liste.pdf',
      })
      expect(await speakerCongregationNamed(tx, from.id, congregationId + 1)).toBeNull()
      expect(await speakerListFileOf(tx, from.id, congregationId + 1)).toBeNull()
    })
  })
})
