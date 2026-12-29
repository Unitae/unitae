import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { IMPORT_PROGRESS_CAP } from '~/shared/constants/limits'
import type { TransactionClient } from '~/shared/infra/db.server'
import { kindIdOf } from '~/tests/helpers/territory-kinds'
import { at, EAST, WEST } from '~/tests/helpers/zone-fixture'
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

// What the job locks and writes first, in order.
const steps = vi.hoisted(() => [] as string[])
vi.mock('~/features/territories/index.server', async importOriginal => {
  const original = await importOriginal<typeof import('~/features/territories/index.server')>()
  return {
    ...original,
    lockKinds: (...args: Parameters<typeof original.lockKinds>) => {
      steps.push('lock')
      return original.lockKinds(...args)
    },
  }
})
vi.mock('./import-configuration.server', async importOriginal => {
  const original = await importOriginal<typeof import('./import-configuration.server')>()
  return {
    ...original,
    importSettings: (...args: Parameters<typeof original.importSettings>) => {
      steps.push('write')
      return original.importSettings(...args)
    },
  }
})

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { buildExportSteps } = await import('./export-congregation.server')
const { runImport } = await import('./import-congregation.server')
const { validateImport } = await import('./validate-congregation-import.server')
const m = await import('~/i18n/paraglide/messages')
const { update: updateAttribution } = await import('~/features/territories/server/attribution.aggregate')
const { runCampaignLifecycleSweep } = await import('~/features/territories/jobs/handle-campaign-lifecycle-work.server')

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
          const { id } = await tx.territory.create({
            data: { number, kindId: await kindIdOf(tx, congregationId), congregationId },
          })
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
      // Its own end options, the column defaults, settle the loans: its end will not run again.
      expect(loans.paused).toMatchObject({ pausedBy: null, pausedAt: null, open: true })
      expect(loans['for the campaign']).toMatchObject({ campaign: 'Convention', open: false })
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

describe('a running campaign that cannot go on beside another', () => {
  it('is restored as ended, and its own end options settle its loans', async () => {
    await inWorld(async world => {
      await targetCampaign(world)
      await world.restore(world.files)

      const { campaigns, loans } = await readBack(world)
      expect(campaigns.map(each => [each.name, each.endedAt != null])).toEqual([
        ['Memorial', true],
        ['Convention', true],
        ['Already here', false],
      ])
      // It returns the loans it had paused, and leaves its own out.
      expect(loans.paused).toEqual({ ...REGULAR, open: false })
      expect(loans['for the campaign']).toEqual({ ...REGULAR, campaign: 'Convention' })
      expect(loans['still paused'].pausedBy).toBe('Memorial')
    })
  })

  it('resumes what it had paused, which the app can then return beside the loan made for the campaign', async () => {
    await inWorld(async world => {
      await targetCampaign(world)
      const before = Date.now()
      await world.restore(
        withCampaign(world.files, 'Convention', { endCloseCampaign: true, endRegularAction: 'Resume' }),
      )
      const after = Date.now()

      const { loans } = await readBack(world)
      expect(loans.paused).toMatchObject({ campaign: null, pausedBy: null, pausedAt: null, open: true })
      const resumedAt = loans.paused.lateDate.getTime() - REGULAR.lateDate.getTime() + day('2026-06-01').getTime()
      expect(resumedAt).toBeGreaterThanOrEqual(before)
      expect(resumedAt).toBeLessThanOrEqual(after)
      expect(loans['for the campaign']).toEqual({ ...REGULAR, campaign: 'Convention', open: false })

      const { tx, targetId } = world
      const resumed = await tx.attribution.findFirstOrThrow({ where: { congregationId: targetId, notes: 'paused' } })
      const { id, publisherId, notes, startDate } = resumed
      await updateAttribution(tx as unknown as TransactionClient, id, targetId, 0, {
        publisherId,
        notes,
        type: 'Default',
        startDate,
        endDate: new Date(),
      })
    })
  })

  const STARTED_ELSEWHERE = { startDate: day('2026-04-01'), endDate: day('2026-04-30') }
  const PLANNED = { startDate: '2099-06-01T00:00:00.000Z', endDate: '2099-06-30T00:00:00.000Z', activatedAt: null }
  const IN_2099 = { startDate: day('2099-06-30'), endDate: day('2099-07-30'), activatedAt: null }
  it.each([
    ['ended when both started, on other days', STARTED_ELSEWHERE, {}, 'ended'],
    ['ended when they share a single day', { startDate: day('2026-05-01'), endDate: day('2026-06-01') }, {}, 'ended'],
    ['running when the other one has ended', { endedAt: day('2026-07-11') }, {}, 'not ended'],
    ['planned when it comes after the running one', {}, PLANNED, 'not ended'],
    ['left out when it was only planned, on the same days', IN_2099, PLANNED, 'left out'],
  ])('is %s', async (_, target, changes, expected) => {
    await inWorld(async world => {
      await targetCampaign(world, target)
      await world.restore(withCampaign(world.files, 'Convention', changes))

      const found = (await readBack(world)).campaigns.find(each => each.name === 'Convention')
      const outcome = found == null ? 'left out' : found.endedAt == null ? 'not ended' : 'ended'
      expect(outcome).toBe(expected)
    })
  })
})

describe('the next daily run', () => {
  it.each([
    ['an older archive of a campaign that has ended here since', true],
    ['a campaign whose dates passed without it starting', false],
  ])('touches no loan of today after a restore of %s', async (_, endedHere) => {
    await inWorld(async world => {
      const { tx, targetId, restore, files } = world
      if (endedHere) {
        await restore(files)
        await tx.campaign.updateMany({ where: { congregationId: targetId }, data: { endedAt: day('2026-07-01') } })
      }
      await restore(withCampaign(files, 'Convention', { activatedAt: null }))
      const before = await readBack(world)

      await runCampaignLifecycleSweep(tx as unknown as TransactionClient, targetId, new Date())

      expect(await readBack(world)).toEqual(before)
    })
  })
})

describe('a campaign left out', () => {
  it('is one that never started and whose dates are past, even with no other campaign', async () => {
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
    ['a rest period the database cannot hold', { restPeriodDays: 3_000_000_000 }],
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

it('restores a loan whose pause does not read as not paused', async () => {
  await inWorld(async world => {
    const attributions = world.files.attributions.map(loan =>
      loan.notes === 'still paused' ? { ...loan, pausedAt: 'not a date' } : loan,
    )
    await world.restore({ ...world.files, attributions })

    expect((await readBack(world)).loans['still paused']).toEqual(REGULAR)
  })
})

describe('buildings brought into a congregation with zones', () => {
  it('go to the zone they lie in, whatever the archive had linked, and the zones are locked first', async () => {
    await inWorld(async ({ tx, targetId, files, restore }) => {
      await tx.territoryKind.create({ data: { key: 'Classical', mode: 'Zone', congregationId: targetId } })
      const drawn = await tx.territory.create({
        data: {
          number: 'Z1',
          kindId: await kindIdOf(tx, targetId),
          zone: [...WEST, WEST[0]],
          congregationId: targetId,
        },
      })
      const [inside, outside] = [at(50, 50), at(500, 500)]
      const building = { street: 'Rue des Lilas', zip: '69001', active: true, inTerritory: true, inOpenData: false }
      const survey = { prospectionDate: '2026-05-01T00:00:00.000Z', notes: '', importantNotes: '' }
      const entrance = { kind: 'Residential', shopKind: '', homes: 5, access: TerritoryAccess.Intercom, notes: '' }
      steps.length = 0

      await restore({
        ...files,
        // Says nothing of how types are made: the congregation's own way holds.
        'territory-kinds': [],
        territories: [...files.territories, { id: 900, number: 'Z1', type: 'Classical', notes: '' }],
        buildings: [
          { id: 1, number: '1', latitude: inside.lat, longitude: inside.lng, ...building, ...survey },
          { id: 2, number: '2', latitude: outside.lat, longitude: outside.lng, ...building, ...survey },
        ],
        'building-entrances': [
          { id: 1, ...entrance },
          { id: 2, ...entrance },
        ],
        'building-entrance-links': [
          { buildingId: 1, entranceId: 1 },
          { buildingId: 2, entranceId: 2 },
        ],
        'territory-entrance-links': [{ territoryId: 900, entranceId: 2 }],
      })

      const held = await tx.building.findMany({
        where: { entrances: { some: { territories: { some: { id: drawn.id } } } } },
        select: { number: true },
      })
      expect(held).toEqual([{ number: '1' }])
      expect(steps).toEqual(['lock', 'write'])
    })
  })

  it('restore how each type is made and the zones, which take their entrances', async () => {
    await inWorld(async ({ tx, targetId, files, restore }) => {
      await tx.territoryKind.create({ data: { key: 'Classical', congregationId: targetId } })
      await tx.territoryKind.create({ data: { key: 'Phone', mode: 'Zone', congregationId: targetId } })
      const { lat: latitude, lng: longitude } = at(50, 50)
      const position = { latitude, longitude }

      await restore({
        ...files,
        territories: files.territories.map(row => (row.number === '2' ? { ...row, zone: [...WEST, WEST[0]] } : row)),
        'territory-kinds': [{ id: 1, key: 'Classical', name: null, isBuiltIn: true, mode: 'Zone' }],
        buildings: [
          {
            id: 1,
            number: '1',
            street: 'Rue A',
            zip: '69001',
            active: true,
            prospectionDate: '2026-05-01',
            inTerritory: true,
            inOpenData: false,
            notes: '',
            importantNotes: '',
            ...position,
          },
        ],
        'building-entrances': [
          { id: 1, kind: 'Residential', shopKind: '', access: TerritoryAccess.Intercom, notes: '' },
        ],
        'building-entrance-links': [{ buildingId: 1, entranceId: 1 }],
        'territory-entrance-links': [],
      })

      const kinds = await tx.territoryKind.findMany({ where: { congregationId: targetId }, orderBy: { key: 'asc' } })
      expect(kinds.map(({ key, mode }) => [key, mode])).toEqual([
        ['Classical', 'Zone'],
        ['Commerces', 'Entrance'],
        ['Phone', 'Zone'],
      ])
      const drawn = await tx.territory.findFirstOrThrow({
        where: { congregationId: targetId, number: '2' },
        include: { entrances: true },
      })
      expect(drawn.zone).toEqual([...WEST, WEST[0]])
      expect(drawn.entrances).toHaveLength(1)
    })
  })

  it('move the entrances that were here already, by the zones and the modes of the archive', async () => {
    await inWorld(async ({ tx, targetId, files, restore }) => {
      const ring = (zone: typeof WEST) => [...zone, zone[0]]
      await tx.territoryKind.create({ data: { key: 'Classical', congregationId: targetId } })
      const own = await tx.territory.create({
        data: { number: '1', kindId: await kindIdOf(tx, targetId), zone: ring(WEST), congregationId: targetId },
      })
      const entranceAt = async (metres: number) => {
        const { lat: latitude, lng: longitude } = at(metres, 50)
        const place = { latitude, longitude, congregationId: targetId }
        const survey = { active: true, prospectionDate: day('2026-05-01') }
        const building = await tx.building.create({
          data: { number: String(metres), street: 'Rue A', zip: '69001', ...survey, ...place },
        })
        const links = { buildings: { connect: { id: building.id } }, territories: { connect: { id: own.id } } }
        const entrance = await tx.buildingEntrance.create({
          data: { kind: 'Residential', access: TerritoryAccess.Intercom, ...place, ...links },
        })
        return entrance.id
      }
      const [west, east] = [await entranceAt(50), await entranceAt(150)]
      const zones: Record<string, typeof WEST> = { 1: ring(EAST), 2: ring(WEST) }

      await restore({
        ...files,
        territories: files.territories.map(row => ({ ...row, zone: zones[String(row.number)] ?? null })),
        'territory-kinds': [{ id: 1, key: 'Classical', name: null, isBuiltIn: true, mode: 'Zone' }],
      })

      const held = await tx.territory.findMany({
        where: { congregationId: targetId },
        orderBy: { number: 'asc' },
        select: { number: true, entrances: { select: { id: true } } },
      })
      expect(held).toEqual([
        { number: '1', entrances: [{ id: east }] },
        { number: '2', entrances: [{ id: west }] },
        { number: '3', entrances: [] },
      ])
    })
  })

  it('are checked before the import, which names the zones that will be left out or erased', async () => {
    await inWorld(async ({ tx, targetId, files }) => {
      const zone = [...WEST, WEST[0]]
      await tx.territory.create({
        data: { number: 'Z1', kindId: await kindIdOf(tx, targetId), zone, congregationId: targetId },
      })
      // Territory 3 has a zone here, and the archive makes it another type.
      await tx.territory.create({
        data: { number: '3', kindId: await kindIdOf(tx, targetId), zone: [...EAST, EAST[0]], congregationId: targetId },
      })
      const zip = new JsZip()
      zip.file('manifest.json', JSON.stringify({ version: ARCHIVE_VERSION, entityCounts: {} }))
      zip.file(
        'data/territories.ndjson',
        files.territories
          .map(row =>
            JSON.stringify({
              ...row,
              type: row.number === '3' ? 'Phone' : row.type,
              zone: row.number === '2' ? zone : null,
            }),
          )
          .join('\n'),
      )
      job.tx = tx
      job.archive = await zip.generateAsync({ type: 'nodebuffer' })

      const { warnings } = await validateImport('archive', targetId)

      expect(warnings).toContain(m.import_warning_zones({ count: 1, list: '2' }))
      expect(warnings).toContain(m.import_warning_zones_erased({ count: 1, list: '3' }))
    })
  })
})
