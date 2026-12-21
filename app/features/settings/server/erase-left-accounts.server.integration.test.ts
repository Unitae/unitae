import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { filledAccount, inCongregation, leftBehind, NOTHING, owner } from './erase-account.test-fixture'

const { audited } = vi.hoisted(() => ({ audited: [] as { action: string; entityId?: number | null }[] }))
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: (entry: { action: string; entityId?: number | null }) => {
    audited.push({ action: entry.action, entityId: entry.entityId })
  },
}))

const { eraseLeftAccounts } = await import('./erase-left-accounts.server')

beforeEach(() => {
  audited.length = 0
})
afterAll(async () => {
  await owner.$disconnect()
})

describe('eraseLeftAccounts', () => {
  it('erases the account of an anonymised record, and no other', async () => {
    await inCongregation(async (tx, ids) => {
      const gone = await filledAccount(tx, ids, { email: 'gone@erase.test', recordAnonymized: true })
      const leftOnly = await filledAccount(tx, ids, { email: 'left@erase.test' })

      expect(await eraseLeftAccounts(tx, ids.congregationId, 0)).toEqual({ erased: 1, skipped: 0, cleaned: 0 })

      expect(await leftBehind(tx, gone)).toEqual(NOTHING)
      expect((await tx.userAccount.findUniqueOrThrow({ where: { id: leftOnly } })).email).toBe('left@erase.test')
      expect(audited).toEqual([{ action: 'user.anonymized', entityId: gone }])
      // A second night finds nothing to do.
      expect(await eraseLeftAccounts(tx, ids.congregationId, 0)).toEqual({ erased: 0, skipped: 0, cleaned: 0 })
    })
  })

  it('erases an administrator, but keeps the last one, even when both left', async () => {
    await inCongregation(async (tx, ids) => {
      const first = await filledAccount(tx, ids, { email: 'first@erase.test', admin: true, recordAnonymized: true })
      const last = await filledAccount(tx, ids, { email: 'last@erase.test', admin: true, recordAnonymized: true })

      expect(await eraseLeftAccounts(tx, ids.congregationId, 0)).toEqual({ erased: 1, skipped: 1, cleaned: 0 })

      const kept = await tx.userAccount.findUniqueOrThrow({ where: { id: last } })
      expect(kept).toMatchObject({ email: 'last@erase.test', active: true, anonymizedAt: null })
      expect(audited.map(entry => entry.entityId)).toEqual([first])

      // Once another administrator exists, the next night erases it.
      await filledAccount(tx, ids, { email: 'new@erase.test', admin: true })
      expect(await eraseLeftAccounts(tx, ids.congregationId, 0)).toEqual({ erased: 1, skipped: 0, cleaned: 0 })
    })
  })

  it('clears what an account anonymised earlier still holds, without anonymising it again', async () => {
    await inCongregation(async (tx, ids) => {
      const old = await filledAccount(tx, ids, { email: 'deleted-1@anonymized.local', anonymized: true })

      expect(await eraseLeftAccounts(tx, ids.congregationId, 0)).toEqual({ erased: 0, skipped: 0, cleaned: 1 })

      expect(await leftBehind(tx, old)).toEqual(NOTHING)
      expect(audited).toEqual([])
    })
  })
})
