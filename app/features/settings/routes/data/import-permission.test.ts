import { beforeEach, describe, expect, it, vi } from 'vitest'

// An import restores roles, their permissions, accounts and role assignments from the archive, so it
// can grant anything: only an admin may run one, whatever else the caller holds. Queued jobs are
// recorded in memory, so the tests assert on whether an import was started.

const { queued, checks } = vi.hoisted(() => ({
  queued: [] as string[],
  checks: new Map<string, unknown>(),
}))

// The confirmation starts only once the archive's check passed for the caller, so every confirmation carries one.
vi.mock('~/features/settings/server/data-check-queue.server', () => ({
  dataCheckQueue: {
    getJob: vi.fn(async (id: string) => checks.get(id)),
  },
}))

vi.mock('~/features/settings/server/data-transfer-queue.server', () => ({
  dataTransferQueue: {
    add: vi.fn(async (_name: string, data: { storageKey: string }) => {
      queued.push(data.storageKey)
      return { id: '6a1f2c3d-0000-4000-8000-000000000081' }
    }),
  },
}))
vi.mock('~/features/settings/server/import-congregation.server', () => ({ validateImport: vi.fn() }))
vi.mock('~/shared/infra/file-storage.server', () => ({
  buildStorageKey: (congregationId: number, feature: string, filename: string) =>
    `${congregationId}/${feature}/${filename}`,
  uploadFile: vi.fn(),
}))

const { Permission } = await import('~/shared/types/permission')
const { formRequest, respond, routeContext } = await import('~/tests/helpers/route-action')
const { action } = await import('./settings')

const ARCHIVE = '6f1c2b0e-8d4a-4e8b-9c3f-1a2b3c4d5e6f'

function confirm(permissions: (typeof Permission)[keyof typeof Permission][], archive = ARCHIVE) {
  checks.set('6a1f2c3d-0000-4000-8000-0000000000c1', {
    id: '6a1f2c3d-0000-4000-8000-0000000000c1',
    data: { congregationId: 1, userId: 7, storageKey: `1/imports/${archive}.unitae`, locale: 'fr' },
    returnvalue: { entityCounts: {}, conflicts: [], warnings: [] },
    failedReason: null,
    getState: async () => 'completed',
  })
  return respond(() =>
    action({
      request: formRequest('https://unitae.example.test/settings/data', {
        intent: 'confirm-import',
        archive,
        check: '6a1f2c3d-0000-4000-8000-0000000000c1',
      }),
      params: {},
      context: routeContext(permissions),
    } as never),
  )
}

beforeEach(() => {
  queued.length = 0
  checks.clear()
})

describe('data action — confirming an import', () => {
  it('starts the import for an admin, of the congregation’s own archive', async () => {
    // An admin's resolved permission set holds every permission.
    const response = await confirm(Object.values(Permission))
    expect(queued).toEqual([`1/imports/${ARCHIVE}.unitae`])
    expect(response.headers.get('Location')).toBe('/settings/data?importJob=6a1f2c3d-0000-4000-8000-000000000081')
  })

  it('refuses a caller who can import but is not an admin', async () => {
    await confirm([Permission.CanImportCongregationData, Permission.CanConfigureCongregation])
    expect(queued).toEqual([])
  })

  it('refuses an archive id it did not mint, a path in particular', async () => {
    await confirm(Object.values(Permission), '../2/imports/x')
    expect(queued).toEqual([])
  })
})
