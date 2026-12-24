import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { IMPORT_PROGRESS_CAP } from '~/shared/constants/limits'
import type { TransactionClient } from '~/shared/infra/db.server'
import { ARCHIVE_VERSION } from './data-transfer.type'

// Publishing campaigns through an archive (2.48): exported from one congregation, restored into another by the
// import job itself, read back. Each test runs in one transaction, rolled back: the job's own scope runs on it.

const job = vi.hoisted(() => ({ tx: null as unknown, archive: null as Buffer | null }))

vi.mock('~/shared/infra/db.server', async importOriginal => ({
  ...(await importOriginal<object>()),
  withScope: (_id: number, run: (db: unknown) => unknown) => run(job.tx),
}))
vi.mock('~/shared/infra/file-storage.server', async importOriginal => ({
  ...(await importOriginal<object>()),
  getFileBuffer: async () => job.archive,
}))
// Written outside the transaction, about rows it rolls back.
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<object>()),
  audit: vi.fn(),
}))

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { buildExportSteps } = await import('./export-congregation.server')
const { runImport } = await import('./import-congregation.server')

const day = (value: string) => new Date(`${value}T00:00:00.000Z`)

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

type Files = Record<string, Record<string, unknown>[]>
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

interface World {
  tx: Tx
  targetId: number
  files: Files
  /** Runs the import job on these files; returns the progress it told. */
  restore: (files: Files) => Promise<number[]>
}

/**
 * The source: an ended campaign over every territory (its loan of 1 returned, the regular loan of 3 still paused by it),
 * and a running one over territories 1 and 2 (Ana holds both for it; her regular loan of 1 is paused by it).
 */
async function inWorld(run: (world: World) => Promise<void>): Promise<void> {
  await testDb
    .$transaction(
      async tx => {
        const db = tx as unknown as TransactionClient
        const stamp = `campaigns-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const scope = (id: number) => tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(id)}'`)
        const congregation = async (suffix: string) =>
          (await tx.congregation.create({ data: { name: stamp + suffix, slug: stamp + suffix, active: true } })).id

        const congregationId = await congregation('-s')
        await scope(congregationId)
        const ana = await tx.member.create({ data: { firstname: 'Ana', lastname: 'Dias', congregationId } })
        const territories = new Map<string, number>()
        for (const number of ['1', '2', '3']) {
          const { id } = await tx.territory.create({ data: { number, type: 'Classical', congregationId } })
          territories.set(number, id)
        }
        const territory = (number: string) => territories.get(number) as number

        const ended = await tx.campaign.create({
          data: {
            name: 'Memorial',
            startDate: day('2026-03-01'),
            endDate: day('2026-03-31'),
            startRegularAction: 'Pause',
            endRegularAction: 'KeepPaused',
            activatedAt: day('2026-03-01'),
            endedAt: day('2026-04-01'),
            congregationId,
          },
        })
        const running = await tx.campaign.create({
          data: {
            name: 'Convention',
            notes: 'Invitations',
            startDate: day('2026-06-01'),
            endDate: day('2026-06-30'),
            restPeriodDays: 20,
            startAutoReassign: true,
            endCloseCampaign: false,
            endRegularAction: 'Close',
            activatedAt: day('2026-06-01'),
            congregationId,
            scope: { create: ['1', '2'].map(number => ({ territoryId: territory(number) })) },
          },
        })
        const loan = (number: string, data: object) =>
          tx.attribution.create({
            data: {
              publisherId: ana.id,
              territoryId: territory(number),
              startDate: day('2026-01-10'),
              lateDate: day('2026-07-10'),
              congregationId,
              ...data,
            },
          })
        await loan('1', { notes: 'returned', campaignId: ended.id, endDate: day('2026-03-20') })
        await loan('3', { notes: 'still paused', pausedAt: day('2026-03-01'), pausedByCampaignId: ended.id })
        await loan('1', { notes: 'paused', pausedAt: day('2026-06-01'), pausedByCampaignId: running.id })
        await loan('1', { notes: 'for the campaign', campaignId: running.id })
        await loan('2', { notes: 'for the campaign only', campaignId: running.id })
        await loan('2', {
          notes: 'returned while paused',
          endDate: day('2026-06-05'),
          pausedAt: day('2026-06-01'),
          pausedByCampaignId: running.id,
        })
        await loan('3', { notes: 'regular' })

        // Through JSON, as the archive carries it.
        const files: Files = {}
        for (const step of buildExportSteps(db, congregationId, { includeFiles: false, includeAuditLogs: false })) {
          files[step.name] = JSON.parse(JSON.stringify(await step.export()))
        }

        const targetId = await congregation('-t')
        await scope(targetId)
        const restore = async (archive: Files) => {
          const zip = new JsZip()
          zip.file('manifest.json', JSON.stringify({ version: ARCHIVE_VERSION, entityCounts: {} }))
          for (const [name, lines] of Object.entries(archive)) {
            zip.file(`data/${name}.ndjson`, lines.map(line => JSON.stringify(line)).join('\n'))
          }
          job.tx = tx
          job.archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
          const progress: number[] = []
          await runImport({
            data: { type: 'import', congregationId: targetId, userId: 0, storageKey: 'archive' },
            updateProgress: async (value: number) => progress.push(value),
          } as never)
          return progress
        }
        await run({ tx, targetId, files, restore })
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
    .catch(error => {
      if (!(error instanceof Rollback)) throw error
    })
}

/** What the target holds, by name and number rather than id. */
async function readBack({ tx, targetId }: World) {
  const campaigns = await tx.campaign.findMany({
    where: { congregationId: targetId },
    orderBy: { startDate: 'asc' },
    include: { scope: { select: { territory: { select: { number: true } } } } },
  })
  const loans = await tx.attribution.findMany({
    where: { congregationId: targetId },
    orderBy: { id: 'asc' },
    include: { campaign: { select: { name: true } }, pausedByCampaign: { select: { name: true } } },
  })
  return {
    campaigns: campaigns.map(({ id, congregationId, createdAt, updatedAt, scope, ...rest }) => ({
      ...rest,
      scope: scope.map(row => row.territory.number).sort(),
    })),
    loanCount: loans.length,
    loans: Object.fromEntries(
      loans.map(loan => [
        loan.notes,
        {
          campaign: loan.campaign?.name ?? null,
          pausedBy: loan.pausedByCampaign?.name ?? null,
          pausedAt: loan.pausedAt,
          lateDate: loan.lateDate,
          open: loan.endDate == null,
        },
      ]),
    ),
  }
}

const REGULAR = { campaign: null, pausedBy: null, pausedAt: null, lateDate: day('2026-07-10'), open: true }

/** The archive with one campaign's row changed. */
function withCampaign(files: Files, name: string, changes: Record<string, unknown>): Files {
  return {
    ...files,
    campaigns: files.campaigns.map(row => (row.name === name ? { ...row, ...changes } : row)),
  }
}

/** A campaign the target has before the restore; running unless told otherwise. */
function targetCampaign({ tx, targetId }: World, data: object = {}) {
  return tx.campaign.create({
    data: {
      name: 'Already here',
      startDate: day('2026-06-10'),
      endDate: day('2026-07-10'),
      activatedAt: day('2026-06-10'),
      congregationId: targetId,
      ...data,
    },
  })
}

const names = async (world: World) => (await readBack(world)).campaigns.map(each => each.name)

describe('campaigns through an archive', () => {
  it('come back with their options, stamps and territories, and their loans still linked and paused', async () => {
    await inWorld(async world => {
      const progress = await world.restore(world.files)

      expect(progress.at(-1)).toBe(100)
      expect(progress.at(-2)).toBe(IMPORT_PROGRESS_CAP)
      expect(await readBack(world)).toEqual({
        campaigns: [
          {
            name: 'Memorial',
            notes: '',
            startDate: day('2026-03-01'),
            endDate: day('2026-03-31'),
            restPeriodDays: null,
            startRegularAction: 'Pause',
            startAutoReassign: false,
            endCloseCampaign: true,
            endRegularAction: 'KeepPaused',
            activatedAt: day('2026-03-01'),
            endedAt: day('2026-04-01'),
            scope: [],
          },
          {
            name: 'Convention',
            notes: 'Invitations',
            startDate: day('2026-06-01'),
            endDate: day('2026-06-30'),
            restPeriodDays: 20,
            startRegularAction: 'Pause',
            startAutoReassign: true,
            endCloseCampaign: false,
            endRegularAction: 'Close',
            activatedAt: day('2026-06-01'),
            endedAt: null,
            scope: ['1', '2'],
          },
        ],
        loanCount: 7,
        loans: {
          returned: { ...REGULAR, campaign: 'Memorial', open: false },
          'still paused': { ...REGULAR, pausedBy: 'Memorial', pausedAt: day('2026-03-01') },
          paused: { ...REGULAR, pausedBy: 'Convention', pausedAt: day('2026-06-01') },
          'for the campaign': { ...REGULAR, campaign: 'Convention' },
          'for the campaign only': { ...REGULAR, campaign: 'Convention' },
          'returned while paused': {
            ...REGULAR,
            pausedBy: 'Convention',
            pausedAt: day('2026-06-01'),
            open: false,
          },
          regular: REGULAR,
        },
      })
    })
  })

  it('restores an archive of 2.47 or older as before: no campaign, every loan regular', async () => {
    await inWorld(async world => {
      const { campaigns: _, 'campaign-territories': __, ...older } = world.files
      older.attributions = older.attributions.map(({ campaignId, pausedAt, pausedByCampaignId, ...loan }) => loan)
      await world.restore(older)

      const { campaigns, loans, loanCount } = await readBack(world)
      expect(campaigns).toEqual([])
      expect(loanCount).toBe(7)
      expect(Object.values(loans).map(({ open, ...loan }) => ({ ...loan, open: true }))).toEqual(
        Array.from({ length: 7 }, () => REGULAR),
      )
    })
  })
})

describe('a campaign the congregation already has', () => {
  it('is joined by the loans of the same archive restored again', async () => {
    await inWorld(async world => {
      await world.restore(world.files)
      await world.restore(world.files)

      const { campaigns, loans, loanCount } = await readBack(world)
      expect(campaigns.map(each => [each.name, each.endedAt, each.scope])).toEqual([
        ['Memorial', day('2026-04-01'), []],
        ['Convention', null, ['1', '2']],
      ])
      expect(loanCount).toBe(14)
      expect(loans.paused.pausedBy).toBe('Convention')
      expect(loans['for the campaign'].campaign).toBe('Convention')
    })
  })

  it.each([
    ['not started', { activatedAt: null }],
    ['still running', {}],
  ])('stays ended when an older archive has it %s', async (_, changes) => {
    await inWorld(async world => {
      const endedAt = day('2026-07-01')
      const { activatedAt } = await targetCampaign(world, {
        name: 'Convention',
        startDate: day('2026-06-01'),
        endDate: day('2026-06-30'),
        endedAt,
      })
      await world.restore(withCampaign(world.files, 'Convention', changes))

      const { campaigns, loans } = await readBack(world)
      expect(campaigns.find(each => each.name === 'Convention')).toMatchObject({ activatedAt, endedAt })
      // Its end will not run again: the loans it would have settled are settled here.
      expect(loans.paused).toMatchObject({ pausedBy: null, pausedAt: null, open: true })
      expect(loans['for the campaign']).toMatchObject({ campaign: 'Convention', open: false })
      expect(loans['for the campaign only']).toMatchObject({ campaign: 'Convention', open: true })
    })
  })

  it('keeps running when a later archive has it ended, so that its own end still resumes what it paused', async () => {
    await inWorld(async world => {
      await world.restore(world.files)
      await world.restore(withCampaign(world.files, 'Convention', { endedAt: '2026-06-15T00:00:00.000Z' }))

      const { campaigns, loans } = await readBack(world)
      expect(campaigns.find(each => each.name === 'Convention')?.endedAt).toBeNull()
      expect(loans.paused.pausedBy).toBe('Convention')
    })
  })
})

describe('a campaign left out', () => {
  it('has its paused loans resumed, and its own loan of the same territory returned', async () => {
    await inWorld(async world => {
      await targetCampaign(world)
      const before = Date.now()
      await world.restore(world.files)
      const after = Date.now()

      const { campaigns, loans } = await readBack(world)
      expect(campaigns.map(each => each.name)).toEqual(['Memorial', 'Already here'])
      expect(loans.paused).toMatchObject({ campaign: null, pausedBy: null, pausedAt: null, open: true })
      const pausedFor = loans.paused.lateDate.getTime() - day('2026-07-10').getTime() + day('2026-06-01').getTime()
      expect(pausedFor).toBeGreaterThanOrEqual(before)
      expect(pausedFor).toBeLessThanOrEqual(after)
      expect(loans['for the campaign']).toEqual({ ...REGULAR, open: false })
      expect(loans['for the campaign only']).toEqual(REGULAR)
      expect(loans['returned while paused']).toMatchObject({ lateDate: REGULAR.lateDate, open: false })
      expect(loans['still paused'].pausedBy).toBe('Memorial')
    })
  })

  it.each([
    ['both started, on other days', { startDate: day('2026-04-01'), endDate: day('2026-04-30') }, {}, false],
    ['sharing a single day', { startDate: day('2026-05-01'), endDate: day('2026-06-01') }, {}, false],
    ['the other one ended, on the same days', { endedAt: day('2026-07-11') }, {}, true],
    [
      'planned for after the running one',
      {},
      { startDate: '2099-06-01T00:00:00.000Z', endDate: '2099-06-30T00:00:00.000Z', activatedAt: null },
      true,
    ],
  ])('or kept, beside another campaign: %s', async (_, target, changes, kept) => {
    await inWorld(async world => {
      await targetCampaign(world, target)
      await world.restore(withCampaign(world.files, 'Convention', changes))

      expect((await names(world)).includes('Convention')).toBe(kept)
    })
  })

  it('is one that never started and whose dates are past, which the next sweep would start and end at once', async () => {
    await inWorld(async world => {
      await world.restore(withCampaign(world.files, 'Convention', { activatedAt: null }))

      expect(await names(world)).toEqual(['Memorial'])
    })
  })

  it('is one whose territories did not come back, rather than widened to all of them', async () => {
    await inWorld(async world => {
      const only = (...numbers: string[]) => ({
        ...world.files,
        territories: world.files.territories.filter(row => numbers.includes(row.number as string)),
      })
      await world.restore(only('3'))
      expect(await names(world)).toEqual(['Memorial'])

      await world.restore(only('1', '3'))
      const { campaigns } = await readBack(world)
      expect(campaigns.map(each => [each.name, each.scope])).toEqual([
        ['Memorial', []],
        ['Convention', ['1']],
      ])
    })
  })

  it('is never guessed: an archive without the file of their territories is refused', async () => {
    await inWorld(async world => {
      const { 'campaign-territories': _, ...files } = world.files
      await expect(world.restore(files)).rejects.toThrow('campaigns without the file of their territories')

      expect(await names(world)).toEqual([])
    })
  })

  it.each([
    ['an unread end', { endedAt: 'not a date' }],
    ['an unread start', { activatedAt: 'not a date' }],
    ['no end stamp at all', { endedAt: undefined }],
    ['reversed dates', { endDate: '2026-02-01T00:00:00.000Z' }],
    ['an unknown option', { endRegularAction: 'Forget' }],
    ['no name', { name: null }],
    ['a rest period that is no whole number', { restPeriodDays: 1.5 }],
  ])('is one whose row does not read, the rest being restored: %s', async (_, changes) => {
    await inWorld(async world => {
      await world.restore(withCampaign(world.files, 'Memorial', changes))

      const { campaigns, loans } = await readBack(world)
      expect(campaigns.map(each => each.name)).toEqual(['Convention'])
      expect(loans['still paused']).toMatchObject({ pausedBy: null, pausedAt: null, open: true })
      expect(loans.returned.campaign).toBeNull()
    })
  })
})
