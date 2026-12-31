import { beforeEach, expect, it, vi } from 'vitest'
import { getLocale } from '~/i18n/paraglide/runtime'

const seen = vi.hoisted(() => ({ locale: '' }))
const deleteFileFromStorage = vi.hoisted(() => vi.fn())
const runImport = vi.hoisted(() => vi.fn())
vi.mock('~/shared/infra/file-storage.server', () => ({ deleteFileFromStorage }))
vi.mock('../server/export-congregation.server', () => ({ runExport: vi.fn() }))
vi.mock('../server/import-congregation.server', () => ({ runImport }))

const { handleDataTransferWork } = await import('./handle-data-transfer-work.server')

const work = (locale?: string) =>
  handleDataTransferWork({ id: '1', data: { type: 'import', congregationId: 1, storageKey: 'key', locale } } as never)

beforeEach(() => {
  deleteFileFromStorage.mockReset()
  runImport.mockReset().mockImplementation(async () => {
    seen.locale = getLocale()
  })
})

it.each([
  ['en', 'en'],
  ['pt-PT', 'pt-PT'],
  [undefined, 'fr'],
  ['xx', 'fr'],
])('imports in the language the archive was checked in: %s', async (locale, expected) => {
  await work(locale)
  expect(seen.locale).toBe(expected)
  expect(deleteFileFromStorage).toHaveBeenCalledWith('key')
})

it('keeps the archive of an import that failed', async () => {
  runImport.mockRejectedValue(new Error('boom'))
  await expect(work('en')).rejects.toThrow('boom')
  expect(deleteFileFromStorage).not.toHaveBeenCalled()
})
