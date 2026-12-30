import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TerritoryAttributionKind } from '~/features/territories/model/territory-attribution-kind.type'
import { type KindKey, TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { BuildingProspectionInput } from '~/features/territories/schemas/building-prospection.schema'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { createOwnKind, HOSTEL, MARKET } from '~/tests/helpers/territory-kinds'
import { EAST, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { computeCoverageByTerritoryType } from './compute-coverage-by-territory-type.server'
import { computeNextTerritoryNumber } from './compute-next-territory-number.server'
import { createAttribution } from './create-attribution.server'
import { createTerritory } from './create-territory.server'
import { fetchAttributionsForStats } from './fetch-attributions-for-stats.server'
import { fetchTerritoryCounts } from './fetch-territory-counts.server'
import { saveBuildingProspection } from './save-building-prospection.server'
import { SURVEYED_KIND_GONE } from './set-building-prospection-data.server'
import { getTerritoriesNeverWorked } from './territories-never-worked.server'
import { EntranceTakenError } from './territory-entrances.server'
import { computeFilters } from './territory-filters.server'
import { getKindAllowedRoleIds } from './territory-kinds.queries'
import { setKindAllowedRoles } from './territory-kinds.server'
import { listTerritoryRows } from './territory-list.queries'
import { findAdjacentTerritories } from './territory-page.queries'
import { updateTerritory } from './update-territory.server'

// Three types a congregation created, whose keys the code cannot know: the hostels made by entrance, the markets made
// of zones the survey asks nothing about, and the schools, surveyed too. Two surveyed ones, because with a single one
// anything that takes "the entrance of some type of the congregation" for "the entrance of this type" goes unseen.
const SCHOOL = {
  key: '3c9e7a55-school',
  name: 'Écoles',
  isBuiltIn: false,
  letter: 'E',
  isSurveyed: true,
  entranceName: 'École',
  durationDays: 75,
} as const
const { Classical } = TerritoryKindKey
const ACTOR = 7
const YEAR = { startDate: new Date(2026, 8, 1), endDate: new Date(2027, 7, 31) }

let own: Awaited<ReturnType<typeof zoneFixture>>

const scoped = <T>(run: Parameters<typeof withScope<T>>[1]) => withScope(own.congregationId, run)
const createOf = (type: KindKey, number: string, entranceIds: number[]) =>
  scoped(tx => createTerritory(tx, { number, type, entranceIds, congregationId: own.congregationId, actorId: ACTOR }))
const numbered = (type: KindKey, number: string) =>
  own
    .territoryOf(type)
    .then(({ id }) => scoped(tx => tx.territory.update({ where: { id }, data: { number }, select: { id: true } })))
const publisher = () =>
  scoped(tx =>
    tx.member.create({
      data: { firstname: 'Paul', lastname: 'Martin', isPublisher: true, congregationId: own.congregationId },
    }),
  )
const attribute = (
  territoryId: number,
  publisherId: number,
  type: TerritoryAttributionKind = TerritoryAttributionKind.Default,
) =>
  scoped(tx =>
    createAttribution(tx, {
      territoryId,
      publisherId,
      type,
      startDate: '2026-10-05',
      notes: '',
      congregationId: own.congregationId,
      actorId: ACTOR,
    }),
  )

async function clearAll() {
  await flushPendingAuditWrites()
  const { congregationId } = own
  await scoped(async tx => {
    await tx.attribution.deleteMany({ where: { congregationId } })
    await tx.member.deleteMany({ where: { congregationId } })
    await tx.role.deleteMany({ where: { congregationId } })
  })
  await own.clear()
  await own.setMode(HOSTEL.key, 'Entrance')
  await own.setMode(SCHOOL.key, 'Entrance')
}

beforeAll(async () => {
  own = await zoneFixture('custom-kinds')
  await scoped(tx => createOwnKind(tx, own.congregationId, SCHOOL))
})
beforeEach(clearAll)
afterAll(async () => {
  if (own == null) return
  await clearAll()
  await own.remove()
})

describe('the entrances of a territory', () => {
  it('are given when it is created, and changed when it is edited', async () => {
    const [first, second] = [
      await own.entranceAt(10, 10, { own: HOSTEL.key }),
      await own.entranceAt(20, 10, { own: HOSTEL.key }),
    ]

    const { id } = await createOf(HOSTEL.key, 'F001', [first])
    expect(await own.entrancesOf(id)).toEqual([first])

    await scoped(tx => updateTerritory(tx, id, own.congregationId, ACTOR, { notes: '', entranceIds: [first, second] }))
    expect(await own.entrancesOf(id)).toEqual([first, second])
  })

  it('are refused when another territory of the type has them, which is named', async () => {
    const entrance = await own.entranceAt(10, 10, { own: HOSTEL.key })
    await createOf(HOSTEL.key, 'F001', [entrance])

    const error = await createOf(HOSTEL.key, 'F002', [entrance]).catch(caught => caught)

    expect(error).toBeInstanceOf(EntranceTakenError)
    expect(error.entrances).toMatchObject([{ id: entrance, territoryNumber: 'F001' }])
  })

  it('are free when only a territory of another type of the congregation has them', async () => {
    const entrance = await own.entranceAt(10, 10, { own: HOSTEL.key })
    const school = await createOf(SCHOOL.key, 'E001', [entrance])

    const hostel = await createOf(HOSTEL.key, 'F001', [entrance])

    expect(await own.entrancesOf(hostel.id)).toEqual([entrance])
    expect(await own.entrancesOf(school.id)).toEqual([entrance])
  })

  it('cannot be taken from a territory of another type of the congregation', async () => {
    const entrance = await own.entranceAt(10, 10, { own: HOSTEL.key })
    const school = await createOf(SCHOOL.key, 'E001', [entrance])
    const hostel = await createOf(HOSTEL.key, 'F001', [])
    const reassignments = [{ entranceId: entrance, fromTerritoryId: school.id }]

    await expect(
      scoped(tx =>
        updateTerritory(tx, hostel.id, own.congregationId, ACTOR, {
          notes: '',
          entranceIds: [entrance],
          reassignments,
        }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(await own.entrancesOf(school.id)).toEqual([entrance])
  })
})

describe('the zone of a territory', () => {
  it('takes only the entrances of its own type, whatever else lies inside', async () => {
    await own.setMode(HOSTEL.key, 'Zone')
    await own.setMode(SCHOOL.key, 'Zone')
    const [hostels, schools] = [await own.territoryOf(HOSTEL.key), await own.territoryOf(SCHOOL.key)]
    const hostel = await own.entranceAt(50, 50, { own: HOSTEL.key })
    const school = await own.entranceAt(60, 50, { own: SCHOOL.key })
    await own.entranceAt(70, 50)

    await own.save(hostels.id, WEST)
    await own.save(schools.id, WEST)

    expect(await own.entrancesOf(hostels.id)).toEqual([hostel])
    expect(await own.entrancesOf(schools.id)).toEqual([school])
  })

  it('takes none for a type the survey does not ask about', async () => {
    await own.entranceAt(50, 50, { own: HOSTEL.key })
    await own.entranceAt(60, 50)
    const market = await own.territoryOf(MARKET.key)

    await own.save(market.id, WEST)

    expect(await own.entrancesOf(market.id)).toEqual([])
    expect(await own.storedZone(market.id)).toEqual([...WEST, WEST[0]])
  })

  it('only keeps off the ground of its own type', async () => {
    await own.setMode(HOSTEL.key, 'Zone')
    const [first, second] = [await own.territoryOf(MARKET.key), await own.territoryOf(MARKET.key)]
    const hostels = await own.territoryOf(HOSTEL.key)
    await own.save(first.id, WEST)

    await own.save(hostels.id, WEST)
    await own.save(second.id, EAST)
    await expect(own.save(second.id, WEST)).rejects.toThrow()
  })
})

describe('the territories of a type', () => {
  it('are the only ones listed when the list is filtered by it, under its name', async () => {
    const hostel = await own.territoryOf(HOSTEL.key)
    for (const key of [SCHOOL.key, MARKET.key, Classical]) await own.territoryOf(key)
    await own.entranceAt(10, 10, { own: HOSTEL.key, territoryIds: [hostel.id] })
    const where = computeFilters(new URLSearchParams({ type: HOSTEL.key }))

    const rows = await scoped(tx =>
      listTerritoryRows(tx, own.congregationId, { where, today: '2026-11-10', campaignMode: false }),
    )

    expect(rows).toMatchObject([
      { id: hostel.id, kind: { key: HOSTEL.key, name: 'Foyers' }, quantity: { entrances: 1 } },
    ])
  })

  it('are neighbours of each other only', async () => {
    const [first, second] = [await numbered(HOSTEL.key, 'F001'), await numbered(HOSTEL.key, 'F003')]
    await numbered(SCHOOL.key, 'F002')
    const around = (number: string) =>
      scoped(tx => findAdjacentTerritories(tx, own.congregationId, { number, kind: { key: HOSTEL.key } }, 'fr'))

    expect(await around('F001')).toEqual({ prev: null, next: { id: second.id, number: 'F003' } })
    expect(await around('F003')).toEqual({ prev: { id: first.id, number: 'F001' }, next: null })
  })

  it('are numbered with its letter, past the numbers already used', async () => {
    const next = (key: string) => scoped(tx => computeNextTerritoryNumber(tx, own.congregationId, key))
    expect(await next(HOSTEL.key)).toBe('F001')

    await numbered(HOSTEL.key, 'F001')
    await numbered(SCHOOL.key, 'F002')

    expect(await next(HOSTEL.key)).toBe('F003')
    expect(await next(SCHOOL.key)).toBe('E002')
    expect(await next(MARKET.key)).toBe('M001')
  })
})

describe('the attributions of a type', () => {
  it('run as long as it says, and never by phone', async () => {
    const [hostel, school] = [await own.territoryOf(HOSTEL.key), await own.territoryOf(SCHOOL.key)]
    const { id: publisherId } = await publisher()

    expect((await attribute(hostel.id, publisherId)).lateDate).toEqual(new Date(2026, 9, 5 + HOSTEL.durationDays))
    await expect(attribute(school.id, publisherId, TerritoryAttributionKind.Phone)).rejects.toThrow(
      'phone_method_not_allowed',
    )
    expect((await attribute(school.id, publisherId)).lateDate).toEqual(new Date(2026, 9, 5 + SCHOOL.durationDays))
  })

  it('are kept for the roles it names, and it alone', async () => {
    const { congregationId } = own
    const [hostel, school] = [await own.territoryOf(HOSTEL.key), await own.territoryOf(SCHOOL.key)]
    const { id: publisherId } = await publisher()
    const { id: roleId } = await scoped(tx => tx.role.create({ data: { key: 'elder', congregationId } }))
    await scoped(tx => setKindAllowedRoles(tx, HOSTEL.key, [roleId], congregationId, ACTOR))

    expect(await scoped(tx => getKindAllowedRoleIds(tx, HOSTEL.key, congregationId))).toEqual([roleId])
    expect(await scoped(tx => getKindAllowedRoleIds(tx, SCHOOL.key, congregationId))).toEqual([])
    await expect(attribute(hostel.id, publisherId)).rejects.toThrow('publisher_role_not_allowed')
    await expect(attribute(school.id, publisherId)).resolves.toMatchObject({ territoryId: school.id })
  })
})

describe('the statistics by type', () => {
  it('count and name each type apart, whether filtered or not', async () => {
    const { congregationId } = own
    const [worked] = [await own.territoryOf(HOSTEL.key), await own.territoryOf(HOSTEL.key)]
    const school = await own.territoryOf(SCHOOL.key)
    await own.territoryOf(Classical)
    const { id: publisherId } = await publisher()
    await attribute(worked.id, publisherId)
    await attribute(school.id, publisherId)
    const read = (territoryKind: KindKey[]) =>
      scoped(async tx => {
        const counts = await fetchTerritoryCounts(tx, congregationId, territoryKind)
        const attributions = await fetchAttributionsForStats(
          tx,
          { ...YEAR, territoryKind, attributionKind: [] },
          congregationId,
        )
        return computeCoverageByTerritoryType(attributions, counts).map(({ label, coverage }) => [label, coverage])
      })

    expect(await read([])).toEqual([
      ['Porte à porte', 0],
      ['Foyers', 50],
      ['Écoles', 100],
    ])
    expect(await read([HOSTEL.key])).toEqual([['Foyers', 50]])
  })

  it('name the territories of the type asked that nobody worked', async () => {
    const hostel = await own.territoryOf(HOSTEL.key)
    await own.territoryOf(SCHOOL.key)

    const { territories } = await scoped(tx =>
      getTerritoriesNeverWorked(tx, { ...YEAR, territoryKind: [HOSTEL.key], attributionKind: [] }, own.congregationId),
    )

    expect(territories.map(territory => territory.id)).toEqual([hostel.id])
  })
})

describe('the survey of a building', () => {
  const EMPTY: BuildingProspectionInput = {
    'prospection-date': '2026-11-10',
    'has-residential': '',
    homes: '',
    phones: '',
    liberals: '',
    access: '',
    'residential-notes': '',
    'shared-entrance-buildings': '',
    shopkinds: [],
    'commerce-notes': [],
    'own-kinds': [],
    'own-kinds-shown': [],
  }
  let buildingId: number
  const survey = (ticked: string[], shown: string[]) =>
    scoped(tx =>
      saveBuildingProspection(tx, {
        buildingId,
        congregationId: own.congregationId,
        actorId: ACTOR,
        sharedWith: null,
        input: { ...EMPTY, 'own-kinds': ticked, 'own-kinds-shown': shown },
      }),
    )
  const found = async () => {
    const rows = await scoped(tx =>
      tx.buildingEntrance.findMany({
        where: { buildings: { some: { id: buildingId } }, territoryKindId: { not: null } },
        select: { territoryKind: { select: { key: true } } },
        orderBy: { id: 'asc' },
      }),
    )
    return rows.map(row => row.territoryKind?.key)
  }

  beforeEach(async () => {
    const building = await scoped(tx =>
      tx.building.create({
        data: { number: '1', street: 'Rue Neuve', zip: '69001', congregationId: own.congregationId },
      }),
    )
    buildingId = building.id
  })

  it('gives it one entrance by type ticked, and keeps it when saved again', async () => {
    const shown = [HOSTEL.key, SCHOOL.key]
    await survey(shown, shown)
    await survey(shown, shown)

    expect(await found()).toEqual([HOSTEL.key, SCHOOL.key])
  })

  it('takes away only what the page showed and was left unticked', async () => {
    await survey([HOSTEL.key, SCHOOL.key], [HOSTEL.key, SCHOOL.key])

    // Someone else created the schools while this page was open: it says nothing of them.
    await survey([], [HOSTEL.key])

    expect(await found()).toEqual([SCHOOL.key])
  })

  it.each([
    ['is not surveyed', MARKET.key],
    ['was removed meanwhile', 'removed'],
  ])('refuses the entrance of a type that %s, and saves nothing', async (_, key) => {
    await expect(survey([HOSTEL.key, key], [HOSTEL.key, key])).rejects.toThrow(SURVEYED_KIND_GONE)

    expect(await found()).toEqual([])
    const building = await scoped(tx => tx.building.findUniqueOrThrow({ where: { id: buildingId } }))
    expect(building.prospectionDate).toBeNull()
  })
})
