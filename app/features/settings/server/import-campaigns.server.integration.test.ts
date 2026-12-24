import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EntityIdMap } from './data-transfer.type'

// Publishing campaigns through an archive (2.48): exported from one congregation, restored into another, read back.
// Each test runs in one transaction, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { buildExportSteps } = await import('./export-congregation.server')
const { importAttributions, importCampaigns, importMembers, importTerritories } = await import(
  './import-congregation.server'
)

const DAY_MS = 24 * 60 * 60 * 1000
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
  restore: (files: Files) => Promise<void>
}

/**
 * The source: an ended campaign over every territory (loan 1-A returned, 3-C still paused by it), and a running one over
 * territories 1 and 2 (Ana holds 1 for it, her regular loan of 1 paused by it).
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
        await loan('2', { notes: 'regular' })

        // Through JSON, as the archive carries it.
        const files: Files = {}
        for (const step of buildExportSteps(db, congregationId, { includeFiles: false, includeAuditLogs: false })) {
          files[step.name] = JSON.parse(JSON.stringify(await step.export()))
        }

        const targetId = await congregation('-t')
        await scope(targetId)
        const restore = async (archive: Files) => {
          const zip = new JsZip()
          for (const [name, lines] of Object.entries(archive)) {
            zip.file(`data/${name}.ndjson`, lines.map(line => JSON.stringify(line)).join('\n'))
          }
          const idMap = new EntityIdMap()
          await importMembers(zip, db, idMap, targetId)
          await importTerritories(zip, db, idMap, targetId)
          await importCampaigns(zip, db, idMap, targetId)
          await importAttributions(zip, db, idMap, targetId)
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
    loans: Object.fromEntries(
      loans.map(loan => [
        loan.notes,
        {
          campaign: loan.campaign?.name ?? null,
          pausedBy: loan.pausedByCampaign?.name ?? null,
          pausedAt: loan.pausedAt,
          lateDate: loan.lateDate,
        },
      ]),
    ),
  }
}

const REGULAR = { campaign: null, pausedBy: null, pausedAt: null, lateDate: day('2026-07-10') }

describe('campaigns through an archive', () => {
  it('come back with their options, stamps and territories, and their loans still linked and paused', async () => {
    await inWorld(async world => {
      await world.restore(world.files)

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
        loans: {
          returned: { ...REGULAR, campaign: 'Memorial' },
          'still paused': { ...REGULAR, pausedBy: 'Memorial', pausedAt: day('2026-03-01') },
          paused: { ...REGULAR, pausedBy: 'Convention', pausedAt: day('2026-06-01') },
          'for the campaign': { ...REGULAR, campaign: 'Convention' },
          regular: REGULAR,
        },
      })
    })
  })

  it('updates a campaign the congregation already has, instead of adding it twice', async () => {
    await inWorld(async world => {
      await world.restore(world.files)
      const later = structuredClone(world.files)
      const convention = later.campaigns.find(row => row.name === 'Convention') ?? {}
      convention.endedAt = '2026-07-01T00:00:00.000Z'
      later['campaign-territories'] = later['campaign-territories'].slice(0, 1)
      await world.restore(later)

      const { campaigns } = await readBack(world)
      expect(campaigns.map(each => [each.name, each.endedAt, each.scope.length])).toEqual([
        ['Memorial', day('2026-04-01'), 0],
        ['Convention', day('2026-07-01'), 1],
      ])
    })
  })

  it('leaves out a running campaign when another one is not over, and resumes the loans it had paused', async () => {
    await inWorld(async world => {
      await world.tx.campaign.create({
        data: {
          name: 'Already here',
          startDate: day('2026-03-15'),
          endDate: day('2026-06-15'),
          activatedAt: day('2026-03-15'),
          congregationId: world.targetId,
        },
      })
      const before = Date.now()
      await world.restore(world.files)

      const { campaigns, loans } = await readBack(world)
      // The ended one comes back even on the same days: it is history.
      expect(campaigns.map(each => each.name)).toEqual(['Memorial', 'Already here'])
      expect(loans['for the campaign']).toEqual(REGULAR)
      expect(loans['still paused'].pausedBy).toBe('Memorial')
      expect(loans.paused).toMatchObject({ campaign: null, pausedBy: null, pausedAt: null })
      const shift = loans.paused.lateDate.getTime() - day('2026-07-10').getTime()
      expect(Math.abs(shift - (before - day('2026-06-01').getTime()))).toBeLessThan(DAY_MS)
    })
  })

  it('leaves out a campaign when none of its territories came back, rather than widen it to all of them', async () => {
    await inWorld(async world => {
      await world.restore({
        ...world.files,
        territories: world.files.territories.filter(row => row.number === '3'),
      })

      const { campaigns } = await readBack(world)
      expect(campaigns.map(each => each.name)).toEqual(['Memorial'])
    })
  })

  it('leaves out a campaign whose row does not read, and restores the rest', async () => {
    await inWorld(async world => {
      const files = structuredClone(world.files)
      const memorial = files.campaigns.find(row => row.name === 'Memorial') ?? {}
      memorial.endedAt = 'not a date'
      await world.restore(files)

      const { campaigns } = await readBack(world)
      expect(campaigns.map(each => each.name)).toEqual(['Convention'])
    })
  })

  it('restores an archive of 2.47 or older as before: no campaign, every loan regular', async () => {
    await inWorld(async world => {
      const { campaigns: _, 'campaign-territories': __, ...older } = world.files
      older.attributions = older.attributions.map(({ campaignId, pausedAt, pausedByCampaignId, ...loan }) => loan)
      await world.restore(older)

      const { campaigns, loans } = await readBack(world)
      expect(campaigns).toEqual([])
      expect(Object.values(loans)).toEqual(Array.from({ length: 5 }, () => REGULAR))
    })
  })
})
