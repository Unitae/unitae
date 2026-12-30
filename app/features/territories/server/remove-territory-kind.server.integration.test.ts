import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { AuditAction, flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { createOwnKind, HOSTEL, kindIdOf, MARKET } from '~/tests/helpers/territory-kinds'
import { WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { KindInCampaignError, removeTerritoryKind } from './remove-territory-kind.server'
import { lockKindsMadeByZone } from './zone-membership.server'

const { Classical } = TerritoryKindKey
const ACTOR = 7
const day = (text: string) => new Date(`${text}T00:00:00Z`)

let own: Awaited<ReturnType<typeof zoneFixture>>
let other: Awaited<ReturnType<typeof zoneFixture>>
let publisherId: number

const scoped = <T>(run: Parameters<typeof withScope<T>>[1]) => withScope(own.congregationId, run)
const remove = (key: string) =>
  scoped(tx => removeTerritoryKind(tx, { congregationId: own.congregationId, actorId: ACTOR }, key))
const exists = async (key: string) =>
  (await scoped(tx => tx.territoryKind.count({ where: { congregationId: own.congregationId, key } }))) === 1

const attribute = (territoryId: number, over: { endDate?: Date; campaignId?: number } = {}) =>
  scoped(tx =>
    tx.attribution.create({
      data: {
        territoryId,
        publisherId,
        startDate: day('2026-09-01'),
        lateDate: day('2026-12-01'),
        congregationId: own.congregationId,
        ...over,
      },
    }),
  )

/** A campaign on these territories: on every one of the congregation when none is given. */
const campaignOn = (name: string, territoryIds: number[], over: { activatedAt?: Date; endedAt?: Date } = {}) =>
  scoped(async tx => {
    const { congregationId } = own
    const campaign = await tx.campaign.create({
      data: {
        name,
        startDate: day('2026-10-01'),
        endDate: day('2026-10-31'),
        congregationId,
        ...over,
      },
    })
    await tx.campaignTerritory.createMany({
      data: territoryIds.map(territoryId => ({ campaignId: campaign.id, territoryId, congregationId })),
    })
    return campaign
  })
const ENDED = { activatedAt: day('2026-10-01'), endedAt: day('2026-11-01') }
const RUNNING = { activatedAt: day('2026-10-01') }
const scopeOf = (campaignId: number) =>
  scoped(async tx => {
    const campaign = await tx.campaign.findUnique({ where: { id: campaignId }, include: { scope: true } })
    return campaign?.scope.map(row => row.territoryId) ?? null
  })

beforeAll(async () => {
  own = await zoneFixture('remove-kind')
  other = await zoneFixture('remove-kind-other')
  publisherId = (
    await scoped(tx =>
      tx.member.create({
        data: { firstname: 'Paul', lastname: 'Martin', isPublisher: true, congregationId: own.congregationId },
      }),
    )
  ).id
})

async function clearAll() {
  await flushPendingAuditWrites()
  const { congregationId } = own
  await scoped(async tx => {
    await tx.attribution.deleteMany({ where: { congregationId } })
    await tx.campaign.deleteMany({ where: { congregationId } })
    await tx.auditLog.deleteMany({ where: { congregationId } })
  })
  await own.clear()
  await scoped(async tx => {
    await tx.territoryKind.deleteMany({ where: { congregationId, isBuiltIn: false } })
    await tx.role.deleteMany({ where: { congregationId } })
    await createOwnKind(tx, congregationId, { ...HOSTEL, mode: 'Zone' })
    await createOwnKind(tx, congregationId, MARKET)
  })
}
beforeEach(clearAll)
afterAll(async () => {
  if (own != null) {
    await clearAll()
    await scoped(tx => tx.member.deleteMany({ where: { congregationId: own.congregationId } }))
    await own.remove()
  }
  await other?.remove()
})

describe('removing a type of the congregation', () => {
  it('takes its territories, out or not, their attributions, past ones included, its entrances and its roles', async () => {
    const [out, returned, never] = [
      await own.territoryOf(HOSTEL.key),
      await own.territoryOf(HOSTEL.key),
      await own.territoryOf(HOSTEL.key),
    ]
    await own.entranceAt(50, 50, { own: HOSTEL.key, territoryIds: [out.id] })
    await own.entranceAt(500, 50, { own: HOSTEL.key })
    await own.save(never.id, WEST)
    await attribute(out.id, { endDate: day('2026-10-01') })
    await attribute(out.id)
    await attribute(returned.id, { endDate: day('2026-10-01') })
    const { congregationId } = own
    const kindId = await scoped(async tx => {
      const role = await tx.role.create({ data: { key: 'elder', congregationId } })
      const id = await kindIdOf(tx, congregationId, HOSTEL.key)
      await tx.territoryKindAllowedRole.create({ data: { kindId: id, roleId: role.id, congregationId } })
      return id
    })

    await remove(HOSTEL.key)

    expect(await exists(HOSTEL.key)).toBe(false)
    const left = await scoped(async tx => ({
      territories: await tx.territory.count({ where: { congregationId } }),
      attributions: await tx.attribution.count({ where: { congregationId } }),
      entrances: await tx.buildingEntrance.count({ where: { congregationId } }),
      allowedRoles: await tx.territoryKindAllowedRole.count({ where: { congregationId } }),
      roles: await tx.role.count({ where: { congregationId } }),
      buildings: await tx.building.count({ where: { congregationId } }),
    }))
    expect(left).toEqual({ territories: 0, attributions: 0, entrances: 0, allowedRoles: 0, roles: 1, buildings: 2 })

    const [entry] = await scoped(tx =>
      tx.auditLog.findMany({ where: { congregationId, action: AuditAction.TerritoryKindRemoved } }),
    )
    expect(entry).toMatchObject({ actorId: ACTOR, entityType: 'TerritoryKind', entityId: kindId })
    expect(JSON.parse(entry?.metadata ?? '{}')).toEqual({
      key: HOSTEL.key,
      name: HOSTEL.name,
      letter: HOSTEL.letter,
      territories: 3,
      attributions: 3,
      entrances: 2,
    })
  })

  it('leaves the other types their territories, their attributions and their entrances', async () => {
    const [homes, market] = [await own.territoryOf(Classical), await own.territoryOf(MARKET.key)]
    await own.territoryOf(HOSTEL.key)
    const entrance = await own.entranceAt(50, 50, { territoryIds: [homes.id] })
    const attributions = [await attribute(homes.id), await attribute(market.id, { endDate: day('2026-10-01') })]

    await remove(HOSTEL.key)

    expect(await own.entrancesOf(homes.id)).toEqual([entrance])
    const { congregationId } = own
    const left = await scoped(async tx => ({
      territories: await tx.territory.findMany({
        where: { congregationId },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
      attributions: await tx.attribution.findMany({
        where: { congregationId },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    }))
    expect(left.territories.map(row => row.id)).toEqual([homes.id, market.id])
    expect(left.attributions.map(row => row.id)).toEqual(attributions.map(row => row.id))
    expect(await exists(MARKET.key)).toBe(true)
  })

  it('leaves the entrances of the congregation’s other types, and the same type of another congregation', async () => {
    const SCHOOL = { key: 'schools', name: 'Écoles', letter: 'E' }
    await scoped(tx => createOwnKind(tx, own.congregationId, SCHOOL))
    const school = await own.territoryOf(SCHOOL.key)
    const linked = await own.entranceAt(50, 50, { own: SCHOOL.key, territoryIds: [school.id] })
    const free = await own.entranceAt(500, 50, { own: SCHOOL.key })
    await own.entranceAt(60, 50, { own: HOSTEL.key })
    const theirs = await other.territoryOf(HOSTEL.key)
    const theirEntrance = await other.entranceAt(50, 50, { own: HOSTEL.key, territoryIds: [theirs.id] })

    await remove(HOSTEL.key)

    const left = await scoped(tx =>
      tx.buildingEntrance.findMany({
        where: { congregationId: own.congregationId },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    )
    expect(left.map(row => row.id)).toEqual([linked, free])
    expect(await own.entrancesOf(school.id)).toEqual([linked])
    expect(await other.entrancesOf(theirs.id)).toEqual([theirEntrance])
  })

  it('waits for a territory or a survey being saved, then takes what it left', async () => {
    let removed: Promise<unknown> = Promise.resolve()
    await scoped(async tx => {
      await lockKindsMadeByZone(tx, own.congregationId)
      const kindId = await kindIdOf(tx, own.congregationId, HOSTEL.key)
      removed = remove(HOSTEL.key)
      await own.someoneWaits()
      await tx.territory.create({ data: { number: 'late', kindId, congregationId: own.congregationId } })
    })
    await removed

    expect(await exists(HOSTEL.key)).toBe(false)
    expect(await scoped(tx => tx.territory.count({ where: { congregationId: own.congregationId } }))).toBe(0)
  })

  it('refuses a built-in type, and one the congregation does not have', async () => {
    await scoped(tx => tx.territoryKind.deleteMany({ where: { congregationId: own.congregationId, key: MARKET.key } }))

    await expect(remove(Classical)).rejects.toThrow('territory_kind_built_in')
    await expect(remove(MARKET.key)).rejects.toMatchObject({ code: 'NOT_FOUND' })

    const theirs = await withScope(other.congregationId, tx =>
      tx.territoryKind.count({ where: { congregationId: other.congregationId, key: MARKET.key } }),
    )
    expect(theirs).toBe(1)
    expect(await exists(Classical)).toBe(true)
  })
})

describe('removing a type that campaigns cover', () => {
  it.each([
    ['running', RUNNING],
    ['to come', {}],
  ])('is refused while a campaign %s covers nothing else, and deletes nothing', async (_when, state) => {
    const territory = await own.territoryOf(HOSTEL.key)
    await attribute(territory.id)
    await campaignOn('Visite des foyers', [territory.id], state)

    const error = await remove(HOSTEL.key).catch(caught => caught)

    expect(error).toBeInstanceOf(KindInCampaignError)
    expect(error).toMatchObject({ campaign: 'Visite des foyers' })
    expect(await exists(HOSTEL.key)).toBe(true)
    expect(await scoped(tx => tx.attribution.count({ where: { congregationId: own.congregationId } }))).toBe(1)
  })

  it('takes with it an ended campaign that covered nothing else', async () => {
    const territory = await own.territoryOf(HOSTEL.key)
    const ended = await campaignOn('Visite des foyers', [territory.id], ENDED)
    await attribute(territory.id, { campaignId: ended.id, endDate: day('2026-11-01') })

    await remove(HOSTEL.key)

    expect(await scopeOf(ended.id)).toBeNull()
  })

  it('keeps an ended campaign that another type still has an attribution of', async () => {
    const [hostel, homes] = [await own.territoryOf(HOSTEL.key), await own.territoryOf(Classical)]
    const ended = await campaignOn('Visite des foyers', [hostel.id], ENDED)
    const kept = await attribute(homes.id, { campaignId: ended.id, endDate: day('2026-11-01') })

    await remove(HOSTEL.key)

    expect(await scopeOf(ended.id)).toEqual([])
    const row = await scoped(tx => tx.attribution.findUniqueOrThrow({ where: { id: kept.id } }))
    expect(row.campaignId).toBe(ended.id)
  })

  it('leaves a campaign on several types the territories of the others, never the whole congregation', async () => {
    const [hostel, homes] = [await own.territoryOf(HOSTEL.key), await own.territoryOf(Classical)]
    await own.territoryOf(Classical)
    const running = await campaignOn('Mémorial', [hostel.id, homes.id], RUNNING)

    await remove(HOSTEL.key)

    expect(await scopeOf(running.id)).toEqual([homes.id])
  })

  it('goes ahead under a campaign on the whole congregation, which stays so', async () => {
    await own.territoryOf(HOSTEL.key)
    const running = await campaignOn('Mémorial', [], RUNNING)

    await remove(HOSTEL.key)

    expect(await scopeOf(running.id)).toEqual([])
    expect(await exists(HOSTEL.key)).toBe(false)
  })
})
