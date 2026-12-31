import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
// Exercise the real production scope wrapper so this test covers the actual RLS setter.
import { LockTimeoutError } from '~/shared/errors/app-error.server'
import { afterCommit } from './after-commit.server'
import { withScope } from './db.server'
import { inSavepoint } from './savepoint.server'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

let congregationIdA: number
let congregationIdB: number
const testSuffix = Date.now()

beforeAll(async () => {
  const congA = await testDb.congregation.create({
    data: { name: `Test A ${testSuffix}`, slug: `test-a-${testSuffix}`, active: true },
  })
  const congB = await testDb.congregation.create({
    data: { name: `Test B ${testSuffix}`, slug: `test-b-${testSuffix}`, active: true },
  })
  congregationIdA = congA.id
  congregationIdB = congB.id

  await testDb.userAccount.create({
    data: {
      email: `user-a-${testSuffix}@test.com`,
      password: 'x',
      active: true,
      congregationId: congregationIdA,
      firstname: 'User',
      lastname: 'A',
    },
  })
  await testDb.userAccount.create({
    data: {
      email: `user-b-${testSuffix}@test.com`,
      password: 'x',
      active: true,
      congregationId: congregationIdB,
      firstname: 'User',
      lastname: 'B',
    },
  })
})

afterAll(async () => {
  await testDb.userAccount.deleteMany({ where: { congregationId: { in: [congregationIdA, congregationIdB] } } })
  await testDb.congregation.deleteMany({ where: { id: { in: [congregationIdA, congregationIdB] } } })
  await testDb.$disconnect()
})

/** A task that writes down that it ran. */
function record(ran: string[], what: string): () => Promise<void> {
  return () => {
    ran.push(what)
    return Promise.resolve()
  }
}

describe('RLS withScope isolation', () => {
  it('applique app.congregation_id via set_config, tel que lu par les policies RLS', async () => {
    // Isole le setter du reste de la pile RLS : échoue précisément si set_config
    // écrit la mauvaise variable ou une valeur au mauvais format.
    const rows = await withScope(congregationIdA, tx =>
      tx.$queryRawUnsafe<{ value: string }[]>(`SELECT current_setting('app.congregation_id', true) AS value`),
    )

    expect(rows[0].value).toBe(String(congregationIdA))
  })

  it('ne retourne que les utilisateurs de la congrégation A quand le scope est A', async () => {
    // Pas de filtre applicatif : seul RLS restreint les lignes, donc l'assertion teste vraiment le scope.
    const users = await withScope(congregationIdA, tx => {
      return tx.userAccount.findMany()
    })

    expect(users.length).toBeGreaterThanOrEqual(1)
    expect(users.every((u: { congregationId: number }) => u.congregationId === congregationIdA)).toBe(true)
    expect(users.some((u: { congregationId: number }) => u.congregationId === congregationIdB)).toBe(false)
  })

  it('empêche la congrégation A de voir les données de la congrégation B', async () => {
    const users = await withScope(congregationIdA, tx => {
      return tx.userAccount.findMany({ where: { congregationId: congregationIdB } })
    })

    expect(users).toHaveLength(0)
  })

  it('sans scope (unscopedDb), retourne les utilisateurs de toutes les congrégations', async () => {
    const users = await testDb.userAccount.findMany({
      where: { congregationId: { in: [congregationIdA, congregationIdB] } },
    })

    expect(users.length).toBeGreaterThanOrEqual(2)
  })
})

describe('withScope, what waits for the commit', () => {
  it('runs a task once the writes are saved: a reader outside the transaction then sees them', async () => {
    const email = `after-commit-${testSuffix}@test.com`
    const seen: number[] = []
    await withScope(congregationIdA, async tx => {
      await tx.userAccount.create({
        data: {
          email,
          password: 'x',
          active: true,
          congregationId: congregationIdA,
          firstname: 'After',
          lastname: 'C',
        },
      })
      await afterCommit(tx, async () => {
        seen.push(await testDb.userAccount.count({ where: { email } }))
      })
      expect(seen).toEqual([])
    })
    expect(seen).toEqual([1])
  })

  it('never runs the task of a transaction that rolls back', async () => {
    const ran: string[] = []
    await expect(
      withScope(congregationIdA, async tx => {
        await afterCommit(tx, record(ran, 'sent'))
        throw new Error('refused')
      }),
    ).rejects.toThrow('refused')
    expect(ran).toEqual([])
  })

  it('drops the task of a savepoint that rolls back, and keeps the one before it', async () => {
    const ran: string[] = []
    await withScope(congregationIdA, async tx => {
      await afterCommit(tx, record(ran, 'kept'))
      await inSavepoint(tx, async () => {
        await afterCommit(tx, record(ran, 'undone'))
        throw new Error('notice failed')
      }).catch(() => undefined)
    })
    expect(ran).toEqual(['kept'])
  })
})

describe('withScope lockTimeoutMs', () => {
  type Tx = Parameters<Parameters<typeof withScope>[1]>[0]
  const LOCK = 1_999_999
  const lock = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK}::int, ${congregationIdA}::int)`
  const rename = (tx: Tx, displayName: string) =>
    tx.congregation.update({ where: { id: congregationIdA }, data: { displayName } })
  const nameNow = async () =>
    (await testDb.congregation.findUniqueOrThrow({ where: { id: congregationIdA } })).displayName

  it.each([
    ['an advisory lock', lock],
    ['a row being written', (tx: Tx) => rename(tx, 'waited')],
  ])('gives up on %s another transaction holds, and undoes what was written', async (_, wait) => {
    const before = await nameNow()
    const lastname = 'Undone'

    await withScope(congregationIdA, async holder => {
      await lock(holder)
      await rename(holder, before ?? 'held')
      const save = withScope(
        congregationIdA,
        async tx => {
          await tx.userAccount.updateMany({ where: { congregationId: congregationIdA }, data: { lastname } })
          await wait(tx)
        },
        { lockTimeoutMs: 50 },
      )
      await expect(save).rejects.toThrow(LockTimeoutError)
    })

    expect(await testDb.userAccount.count({ where: { lastname } })).toBe(0)
    expect(await nameNow()).not.toBe('waited')
  })

  it('leaves every other error as it is', async () => {
    const boom = new Error('boom')
    await expect(withScope(congregationIdA, () => Promise.reject(boom), { lockTimeoutMs: 50 })).rejects.toBe(boom)
  })

  it('ends with its transaction, and waits without it', async () => {
    const limit = (tx: Tx) => tx.$queryRaw<{ limit: string }[]>`SELECT current_setting('lock_timeout') AS "limit"`

    expect(await withScope(congregationIdA, limit, { lockTimeoutMs: 50 })).toEqual([{ limit: '50ms' }])
    expect(await withScope(congregationIdA, limit)).toEqual([{ limit: '0' }])
  })
})
