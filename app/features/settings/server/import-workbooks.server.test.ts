import { beforeEach, describe, expect, it, vi } from 'vitest'

const readNdjsonFile = vi.fn()
vi.mock('./ndjson-archive', () => ({ readNdjsonFile: (...args: unknown[]) => readNdjsonFile(...args) }))

const warn = vi.fn()
vi.mock('~/shared/infra/logger.server', () => ({ createLogger: () => ({ warn, info: vi.fn(), error: vi.fn() }) }))

const { importWorkbooks } = await import('./import-workbooks.server')
const { EntityIdMap } = await import('./data-transfer.type')

// Invented themes only. The database is a fake store: what a test reads is what was kept.

const part = { number: 1, section: 'treasures', title: 'Sujet imaginaire', minutes: 10, kind: 'talk' }

function record(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    issue: '2031-09',
    language: 'fr',
    weeks: [{ start: '2031-09-01', reading: 'LIVRE IMAGINAIRE 1-2', parts: [part] }],
    uploadedById: 5,
    createdAt: '2031-08-20T10:00:00.000Z',
    updatedAt: '2031-08-21T10:00:00.000Z',
    ...overrides,
  }
}

interface KeptRow {
  where: { congregationId_issue: { congregationId: number; issue: string } }
  create: {
    congregationId: number
    issue: string
    language: string
    uploadedById: number | null
    unreadWeeks: string[]
    updatedAt: Date
  }
}

/** A store of the kept workbooks, by issue: a second save of an issue replaces the first, as the upsert does. */
function makeDb() {
  const kept = new Map<string, KeptRow>()
  return {
    kept,
    workbook: {
      upsert: vi.fn((args: KeptRow) => {
        kept.set(args.where.congregationId_issue.issue, args)
        return Promise.resolve({ id: 900 })
      }),
    },
  }
}

function archive(rows: unknown[]) {
  readNdjsonFile.mockImplementation((_zip: unknown, name: unknown) => Promise.resolve(name === 'workbooks' ? rows : []))
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('importWorkbooks', () => {
  it('keeps each issue under the target congregation, its uploader remapped to the imported account', async () => {
    archive([record(3)])
    const db = makeDb()
    const idMap = new EntityIdMap()
    idMap.set('user-accounts', 5, 71)

    await importWorkbooks({} as never, db as never, idMap, 42)

    expect(db.kept.get('2031-09')).toMatchObject({
      where: { congregationId_issue: { congregationId: 42, issue: '2031-09' } },
      create: { congregationId: 42, issue: '2031-09', language: 'fr', uploadedById: 71 },
    })
    expect(idMap.getOptional('workbooks', 3)).toBe(900)
  })

  it('keeps the uploader empty when the archive has no account for it', async () => {
    archive([record(3, { uploadedById: 99 })])
    const db = makeDb()

    await importWorkbooks({} as never, db as never, new EntityIdMap(), 42)

    expect(db.kept.get('2031-09')?.create.uploadedById).toBeNull()
  })

  it('keeps the date of its last save, which decides the newest issue of a week', async () => {
    archive([record(3)])
    const db = makeDb()

    await importWorkbooks({} as never, db as never, new EntityIdMap(), 42)

    expect(db.kept.get('2031-09')?.create.updatedAt).toEqual(new Date('2031-08-21T10:00:00.000Z'))
  })

  it('leaves out a row the schema refuses, and keeps the others', async () => {
    archive([
      record(3, { weeks: [{ start: '2031-09-02', reading: 'X', parts: [part] }] }),
      record(4, { issue: '2031-11' }),
    ])
    const db = makeDb()
    const idMap = new EntityIdMap()

    await importWorkbooks({} as never, db as never, idMap, 42)

    expect([...db.kept.keys()]).toEqual(['2031-11'])
    expect(idMap.getOptional('workbooks', 3)).toBeNull()
    expect(idMap.getOptional('workbooks', 4)).toBe(900)
  })

  it('keeps the weeks it could not read (2.47), and an archive of 2.46 or older has none', async () => {
    archive([record(3, { unreadWeeks: ['2031-09-08'] }), record(4, { issue: '2031-11' })])
    const db = makeDb()

    await importWorkbooks({} as never, db as never, new EntityIdMap(), 42)

    expect(db.kept.get('2031-09')?.create.unreadWeeks).toEqual(['2031-09-08'])
    expect(db.kept.get('2031-11')?.create.unreadWeeks).toEqual([])
  })

  it('leaves out a row whose date does not read, rather than saving an invalid date', async () => {
    archive([record(3, { updatedAt: 'pas une date' }), record(4, { issue: '2031-11' })])
    const db = makeDb()
    const idMap = new EntityIdMap()

    await importWorkbooks({} as never, db as never, idMap, 42)

    expect([...db.kept.keys()]).toEqual(['2031-11'])
    expect(idMap.getOptional('workbooks', 3)).toBeNull()
  })
})
