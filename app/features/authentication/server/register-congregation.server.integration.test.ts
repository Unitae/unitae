import { afterAll, describe, expect, it, vi } from 'vitest'
import { syncBuiltInRoleAssignments } from '~/shared/domain/built-in-roles.server'
import { unscopedDb } from '~/shared/infra/db.server'
import { registerCongregation } from './register-congregation.server'

// The last step of the provisioning, made to fail on demand.
vi.mock('~/shared/domain/built-in-roles.server', async importOriginal => {
  const original = await importOriginal<typeof import('~/shared/domain/built-in-roles.server')>()
  return { ...original, syncBuiltInRoleAssignments: vi.fn(original.syncBuiltInRoleAssignments) }
})

const ts = Date.now()
const EMAIL = `register-${ts}@test.com`
const NAME = `Register ${ts}`

const register = () =>
  registerCongregation(NAME, `register-${ts}`, EMAIL, 'a password', 'fr', { emailConfirmed: false })

afterAll(async () => {
  await unscopedDb.userAccount.deleteMany({ where: { email: EMAIL } })
  await unscopedDb.$disconnect()
})

describe('registerCongregation against PostgreSQL', () => {
  it('leaves nothing behind when it stops halfway, so the same person can try again', async () => {
    vi.mocked(syncBuiltInRoleAssignments).mockRejectedValueOnce(new Error('boom'))

    expect(await register()).toEqual({ error: 'provision_failed' })
    expect(await unscopedDb.congregation.count({ where: { name: NAME } })).toBe(0)
    expect(await unscopedDb.userAccount.count({ where: { email: EMAIL } })).toBe(0)

    expect(await register()).toMatchObject({ userId: expect.any(Number) })
    const account = await unscopedDb.userAccount.findUnique({ where: { email: EMAIL } })
    expect(account?.emailVerifiedAt).toBeNull()
    const kinds = await unscopedDb.territoryKind.findMany({
      where: { congregation: { name: NAME } },
      select: { key: true, letter: true, isBuiltIn: true },
      orderBy: { letter: 'asc' },
    })
    expect(kinds).toEqual([
      { key: 'Commerces', letter: 'C', isBuiltIn: true },
      { key: 'Classical', letter: 'D', isBuiltIn: true },
      { key: 'Phone', letter: 'P', isBuiltIn: true },
    ])
  })
})
