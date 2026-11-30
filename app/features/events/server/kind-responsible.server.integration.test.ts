import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// Naming an event kind's own responsible (spec D54): a role the congregation may delegate, or none; never on a built-in
// kind (« Autre évènement » has none). Against the database, in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('./seed-templates.server')
const { setEventKindResponsible } = await import('./kind-responsible.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation(
  fn: (fixture: { db: TransactionClient; congregationId: number; actorId: number }) => Promise<void>,
) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `kind-resp-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const actorId = (
        await tx.userAccount.create({ data: { email: `a-${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      await seedDefaultTemplates(db, congregationId, 'fr')
      await fn({ db, congregationId, actorId })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

const kindOf = (db: TransactionClient, key: string) => db.eventTemplate.findFirstOrThrow({ where: { key } })

describe('setEventKindResponsible', () => {
  it('names a role the congregation may delegate, then none, and logs each change', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const role = await db.role.create({ data: { key: `r-${congregationId}`, name: 'Prédication', congregationId } })
      const kind = await kindOf(db, 'midweek-meeting')
      expect(await setEventKindResponsible(db, kind.id, role.id, congregationId, actorId)).toEqual({ ok: true })
      expect((await kindOf(db, 'midweek-meeting')).responsibleRoleId).toBe(role.id)
      expect(await setEventKindResponsible(db, kind.id, null, congregationId, actorId)).toEqual({ ok: true })
      expect((await kindOf(db, 'midweek-meeting')).responsibleRoleId).toBeNull()
      const logged = await db.auditLog.findMany({
        where: { congregationId, entityType: 'EventTemplate', entityId: kind.id },
        orderBy: { id: 'asc' },
        select: { metadata: true },
      })
      expect(logged.map(row => JSON.parse(String(row.metadata)))).toEqual([
        { responsibleRoleId: { from: null, to: role.id } },
        { responsibleRoleId: { from: role.id, to: null } },
      ])
    })
  })

  it('writes and logs nothing when the role is already the one', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const kind = await kindOf(db, 'midweek-meeting')
      expect(await setEventKindResponsible(db, kind.id, null, congregationId, actorId)).toEqual({ ok: true })
      expect(await db.auditLog.count({ where: { congregationId, entityType: 'EventTemplate' } })).toBe(0)
    })
  })

  it('refuses a role the congregation may not delegate, and any responsible on a built-in kind', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      // An identity role (the sisters): never handed a kind, as for a schedule template.
      const admin = await db.role.create({ data: { key: 'sister', name: null, isBuiltIn: true, congregationId } })
      const kind = await kindOf(db, 'midweek-meeting')
      expect(await setEventKindResponsible(db, kind.id, admin.id, congregationId, actorId)).toEqual({
        ok: false,
        reason: 'role',
      })
      const role = await db.role.create({ data: { key: `r-${congregationId}`, name: 'r', congregationId } })
      const freeform = await db.eventTemplate.findFirstOrThrow({ where: { key: 'freeform', congregationId } })
      expect(await setEventKindResponsible(db, freeform.id, role.id, congregationId, actorId)).toEqual({
        ok: false,
        reason: 'system',
      })
      expect((await kindOf(db, 'midweek-meeting')).responsibleRoleId).toBeNull()
    })
  })

  // A role no longer offered (old data, a role made an identity one since) stays as stored when the form sends it back.
  it('keeps a stored role it would refuse today, sent back unchanged, logging nothing', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const identity = await db.role.create({ data: { key: 'brother', name: null, isBuiltIn: true, congregationId } })
      const kind = await kindOf(db, 'midweek-meeting')
      await db.eventTemplate.update({ where: { id: kind.id }, data: { responsibleRoleId: identity.id } })
      expect(await setEventKindResponsible(db, kind.id, identity.id, congregationId, actorId)).toEqual({ ok: true })
      expect((await kindOf(db, 'midweek-meeting')).responsibleRoleId).toBe(identity.id)
      expect(await db.auditLog.count({ where: { congregationId, entityType: 'EventTemplate' } })).toBe(0)
    })
  })

  it('refuses a role of another congregation', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const stamp = `other-${congregationId}`
      const other = (await db.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      // Written as the other congregation (RLS), then back to this one.
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(other)}'`)
      const foreign = await db.role.create({ data: { key: `f-${stamp}`, name: 'f', congregationId: other } })
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const kind = await kindOf(db, 'midweek-meeting')
      expect(await setEventKindResponsible(db, kind.id, foreign.id, congregationId, actorId)).toEqual({
        ok: false,
        reason: 'role',
      })
    })
  })

  it('is null for a kind of another congregation', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      expect(await setEventKindResponsible(db, 2_000_000_000, null, congregationId, actorId)).toBeNull()
    })
  })
})
