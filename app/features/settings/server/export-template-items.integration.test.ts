import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// The export of a congregation whose parts and duties were written directly from Réglages (plan 9c, round 3): they
// appear in the template files with their rooms and their allowed roles, each under its own item's id. In a congregation
// of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { upsertTemplatePart, upsertTemplateServicePart } = await import('~/features/events/index.server')
const { addTemplateRoom } = await import('~/features/events/index.server')
const { buildExportSteps } = await import('./export-congregation.server')

class Rollback extends Error {}

afterAll(async () => {
  await flushPendingAuditWrites()
  await testDb.$disconnect()
})

async function inCongregation(
  fn: (db: TransactionClient, congregationId: number, actorId: number, stamp: string) => Promise<void>,
) {
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `exti-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await fn(tx as unknown as TransactionClient, congregationId, actorId, stamp)
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

/** The lines one export step writes, by the step's name. */
async function exported(db: TransactionClient, congregationId: number, name: string) {
  const steps = buildExportSteps(db, congregationId, { includeFiles: false, includeAuditLogs: false })
  const step = steps.find(each => each.name === name)
  if (step == null) throw new Error(`no export step ${name}`)
  return (await step.export()) as Record<string, unknown>[]
}

describe('the export of template items written directly', () => {
  it('writes a part with its rooms and roles, and a duty with its roles, under their items’ ids', async () => {
    await inCongregation(async (db, congregationId, actorId, stamp) => {
      const kind = await db.eventTemplate.create({ data: { name: 'Visite', key: stamp, congregationId } })
      const role = await db.role.create({ data: { key: `r-${stamp}`, name: 'Orateur', congregationId } })
      await upsertTemplatePart(
        db,
        kind.id,
        {
          name: 'Discours',
          section: 'Joyaux',
          track: '',
          order: 1,
          durationMin: 30,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [role.id],
          allowedReaderRoleIds: [],
        },
        congregationId,
        actorId,
      )
      const programme = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'programme' } })
      const salle = await addTemplateRoom(db, programme.id, 'Salle B', congregationId, actorId)
      if (salle.outcome !== 'added') throw new Error('the room is not made')
      const part = await db.templateItem.findFirstOrThrow({ where: { name: 'Discours' } })
      await upsertTemplatePart(
        db,
        kind.id,
        {
          id: part.id,
          name: 'Discours',
          section: 'Joyaux',
          track: '',
          order: 1,
          durationMin: 30,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [role.id],
          allowedReaderRoleIds: [],
          roomIds: [salle.id],
        },
        congregationId,
        actorId,
      )
      await upsertTemplateServicePart(
        db,
        kind.id,
        { name: 'Accueil', key: 'accueil', allowedRoleIds: [role.id] },
        congregationId,
        actorId,
      )
      const duty = await db.templateItem.findFirstOrThrow({ where: { name: 'Accueil' } })

      const parts = await exported(db, congregationId, 'programme-template-parts')
      expect(parts.filter(row => row.name === 'Discours').map(row => row.id)).toEqual([part.id])
      const rooms = await exported(db, congregationId, 'programme-template-part-rooms')
      expect(rooms.filter(row => row.templatePartId === part.id)).toHaveLength(2)
      const partRoles = await exported(db, congregationId, 'programme-template-part-allowed-roles')
      expect(partRoles.filter(row => row.partId === part.id)).toEqual([
        { partId: part.id, roleId: role.id, asKind: 'speaker' },
      ])
      const services = await exported(db, congregationId, 'programme-template-service-roles')
      expect(services.filter(row => row.name === 'Accueil').map(row => row.id)).toEqual([duty.id])
      const serviceRoles = await exported(db, congregationId, 'programme-template-service-role-allowed-roles')
      expect(serviceRoles.filter(row => row.servicePartId === duty.id)).toEqual([
        expect.objectContaining({ roleId: role.id }),
      ])
    })
  })
})
