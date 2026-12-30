import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { surveyedEntranceName } from '~/features/territories/model/entrance-kind.type'
import { kindName, kindNameOfOne, TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { AuditAction, flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { createOwnKind, HOSTEL, MARKET } from '~/tests/helpers/territory-kinds'
import { WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'

const baseMap = vi.hoisted(() => ({ present: true }))
vi.mock('~/shared/infra/map-tiles.server', () => ({ getMapTiles: () => (baseMap.present ? {} : null) }))

const { createTerritoryKind, KindTakenError, NoBaseMapError, updateBuiltInKind, updateOwnKind } = await import(
  './save-territory-kind.server'
)

const { Classical, Phone, Commerces } = TerritoryKindKey
const ACTOR = 7
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/
/** A type from before they could be created: it has no name of its own, the message catalogue gives it. */
const HOTEL = { key: 'Hotel', letter: 'H' }

type Fixture = Awaited<ReturnType<typeof zoneFixture>>
type OwnInput = Parameters<typeof createTerritoryKind>[2]
type BuiltInInput = Parameters<typeof updateBuiltInKind>[3]
let own: Fixture
let other: Fixture

const schools: OwnInput = {
  name: 'Écoles',
  letter: 'E',
  isSurveyed: true,
  entranceName: 'École',
  mode: 'Entrance',
  durationDays: 60,
  allowedRoleIds: [],
}
/** The hostels, as their panel shows them. */
const hostels: OwnInput = {
  name: HOSTEL.name,
  letter: HOSTEL.letter,
  isSurveyed: true,
  entranceName: HOSTEL.entranceName,
  mode: 'Zone',
  durationDays: HOSTEL.durationDays,
  allowedRoleIds: [],
}

const who = (fixture = own) => ({ congregationId: fixture.congregationId, actorId: ACTOR })
const create = (over: Partial<OwnInput> = {}, fixture = own) =>
  withScope(fixture.congregationId, tx => createTerritoryKind(tx, who(fixture), { ...schools, ...over }))
const update = (key: string, input: OwnInput) =>
  withScope(own.congregationId, tx => updateOwnKind(tx, who(), key, input))
const updateBuiltIn = (key: TerritoryKindKey, input: Partial<BuiltInInput>) =>
  withScope(own.congregationId, tx =>
    updateBuiltInKind(tx, who(), key, { mode: 'Zone', durationDays: 120, allowedRoleIds: [], ...input }),
  )
const stored = (key: string, fixture = own) =>
  withScope(fixture.congregationId, tx =>
    tx.territoryKind.findFirstOrThrow({
      where: { key, congregationId: fixture.congregationId },
      include: { allowedRoles: { select: { roleId: true }, orderBy: { roleId: 'asc' } } },
    }),
  )
const count = () =>
  withScope(own.congregationId, tx => tx.territoryKind.count({ where: { congregationId: own.congregationId } }))
const role = (key: string, fixture = own) =>
  withScope(fixture.congregationId, tx => tx.role.create({ data: { key, congregationId: fixture.congregationId } }))
async function audits(action: string) {
  await flushPendingAuditWrites()
  const entries = await withScope(own.congregationId, tx =>
    tx.auditLog.findMany({ where: { congregationId: own.congregationId, action }, orderBy: { id: 'asc' } }),
  )
  return entries.map(({ actorId, entityId, metadata }) => ({
    actorId,
    entityId,
    metadata: JSON.parse(metadata ?? '{}'),
  }))
}

beforeAll(async () => {
  own = await zoneFixture('save-kind')
  other = await zoneFixture('save-kind-other')
})
beforeEach(async () => {
  baseMap.present = true
  await flushPendingAuditWrites()
  await own.clear()
  const { congregationId } = own
  await withScope(congregationId, async tx => {
    await tx.territoryKind.deleteMany({ where: { congregationId, isBuiltIn: false } })
    await tx.role.deleteMany({ where: { congregationId } })
    await tx.auditLog.deleteMany({ where: { congregationId } })
    await tx.territoryKind.updateMany({ where: { congregationId }, data: { durationDays: 120 } })
    await createOwnKind(tx, congregationId, { ...HOSTEL, mode: 'Zone' })
    await createOwnKind(tx, congregationId, MARKET)
  })
})
afterAll(async () => {
  for (const fixture of [own, other]) {
    if (fixture == null) continue
    await withScope(fixture.congregationId, tx =>
      tx.role.deleteMany({ where: { congregationId: fixture.congregationId } }),
    )
    await fixture.remove()
  }
})

describe('creating a type', () => {
  it('stores it under a key that says nothing, with its roles', async () => {
    const elders = await role('elder')

    const key = await create({ name: '  Écoles ', allowedRoleIds: [elders.id] })

    expect(key).toMatch(UUID)
    expect(await stored(key)).toMatchObject({
      name: 'Écoles',
      letter: 'E',
      isBuiltIn: false,
      isSurveyed: true,
      entranceName: 'École',
      mode: 'Entrance',
      durationDays: 60,
      allowedRoles: [{ roleId: elders.id }],
    })
    expect(await audits(AuditAction.TerritoryKindCreated)).toEqual([
      {
        actorId: ACTOR,
        entityId: (await stored(key)).id,
        metadata: { name: 'Écoles', letter: 'E', mode: 'Entrance' },
      },
    ])
  })

  it('is always surveyed when made by entrance, and only when asked when made by zone', async () => {
    const byEntrance = await create({ isSurveyed: false })
    const byZone = await create({ name: 'Ports', letter: 'W', mode: 'Zone', isSurveyed: false, entranceName: '' })

    expect((await stored(byEntrance)).isSurveyed).toBe(true)
    expect(await stored(byZone)).toMatchObject({ isSurveyed: false, entranceName: null })
  })

  it.each([
    [{ name: '  ' }, 'territory_kind_name_required'],
    [{ letter: 'e' }, 'territory_kind_letter_invalid'],
    [{ letter: 'ECO' }, 'territory_kind_letter_invalid'],
    [{ entranceName: ' ' }, 'territory_kind_entrance_name_required'],
    [{ isSurveyed: false, entranceName: '' }, 'territory_kind_entrance_name_required'],
  ])('refuses %o', async (over, message) => {
    const before = await count()
    await expect(create(over)).rejects.toThrow(message)
    expect(await count()).toBe(before)
  })

  it.each([
    ['of a type of the congregation', 'Foyers', HOSTEL.key],
    ['of one, whatever its case and accents', 'MARCHES', MARKET.key],
    ['a built-in type is shown with', kindName({ key: Phone, name: null }), Phone],
    ['one territory of a built-in type is shown with', kindNameOfOne({ key: Commerces, name: null }), Commerces],
    ['of a built-in type in capitals', kindName({ key: Classical, name: null }).toUpperCase(), Classical],
  ])('refuses the name %s', async (_what, name, key) => {
    const error = await create({ name }).catch(caught => caught)

    expect(error).toBeInstanceOf(KindTakenError)
    expect(error).toMatchObject({ field: 'name', by: { key }, message: 'territory_kind_name_taken' })
  })

  it('refuses the name the catalogue gives to a type of the congregation', async () => {
    await withScope(own.congregationId, tx => createOwnKind(tx, own.congregationId, HOTEL))

    await expect(create({ name: kindName({ key: 'Hotel', name: null }) })).rejects.toMatchObject({
      field: 'name',
      by: { key: 'Hotel', name: null },
    })
  })

  it.each([
    ['D', Classical, 'DE'],
    ['F', HOSTEL.key, 'FE'],
  ])('refuses the letter %s, already the one of %s, and proposes %s', async (letter, key, suggestion) => {
    const error = await create({ name: 'Fermes', letter }).catch(caught => caught)

    expect(error).toBeInstanceOf(KindTakenError)
    expect(error).toMatchObject({ field: 'letter', by: { key }, letter, suggestion })
  })

  it('needs a base map only when made by zone', async () => {
    baseMap.present = false

    await expect(create({ mode: 'Zone' })).rejects.toThrow(NoBaseMapError)
    await expect(create()).resolves.toMatch(UUID)
  })

  it('does not see the types nor take the roles of another congregation', async () => {
    const foreign = await role('elder', other)
    const theirs = await create({}, other)

    const mine = await create({ allowedRoleIds: [foreign.id] })

    expect(mine).not.toBe(theirs)
    expect((await stored(mine)).allowedRoles).toEqual([])
  })
})

describe('saving a type of the congregation', () => {
  it('writes what changed, and records it', async () => {
    const elders = await role('elder')

    await update(HOSTEL.key, {
      ...hostels,
      name: 'Résidences',
      letter: 'R',
      durationDays: 90,
      allowedRoleIds: [elders.id],
    })

    const kind = await stored(HOSTEL.key)
    expect(kind).toMatchObject({
      name: 'Résidences',
      letter: 'R',
      durationDays: 90,
      entranceName: 'Foyer',
      allowedRoles: [{ roleId: elders.id }],
    })
    expect(await audits(AuditAction.TerritoryKindUpdated)).toEqual([
      {
        actorId: ACTOR,
        entityId: kind.id,
        metadata: {
          key: HOSTEL.key,
          letter: { from: 'F', to: 'R' },
          name: { from: 'Foyers', to: 'Résidences' },
          durationDays: { from: 45, to: 90 },
        },
      },
    ])
  })

  it('records nothing when saved as it is, its own name and letter included', async () => {
    await update(HOSTEL.key, hostels)

    expect(await audits(AuditAction.TerritoryKindUpdated)).toEqual([])
    expect(await audits(AuditAction.TerritoryKindModeChanged)).toEqual([])
  })

  it('refuses the name and the letter of another type', async () => {
    await expect(update(HOSTEL.key, { ...hostels, name: 'marchés' })).rejects.toMatchObject({
      field: 'name',
      by: { key: MARKET.key },
    })
    await expect(update(HOSTEL.key, { ...hostels, letter: 'M' })).rejects.toMatchObject({
      field: 'letter',
      by: { key: MARKET.key },
    })
  })

  it('keeps its letter once it has a territory, and still changes the rest', async () => {
    await own.territoryOf(HOSTEL.key)

    await expect(update(HOSTEL.key, { ...hostels, letter: 'R' })).rejects.toThrow('territory_kind_letter_locked')
    await update(HOSTEL.key, { ...hostels, name: 'Résidences' })

    expect(await stored(HOSTEL.key)).toMatchObject({ name: 'Résidences', letter: 'F' })
  })

  it('changes its letter whatever territories the other types have', async () => {
    await own.territoryOf(MARKET.key)
    await own.territoryOf(Classical)

    await update(HOSTEL.key, { ...hostels, letter: 'R' })

    expect((await stored(HOSTEL.key)).letter).toBe('R')
  })

  it('goes on being surveyed while a building has its entrance', async () => {
    const entrance = await own.entranceAt(50, 50, { own: HOSTEL.key })
    const unsurveyed = { ...hostels, isSurveyed: false }

    await expect(update(HOSTEL.key, unsurveyed)).rejects.toThrow('territory_kind_survey_in_use')
    await withScope(own.congregationId, tx => tx.buildingEntrance.delete({ where: { id: entrance } }))
    await update(HOSTEL.key, unsurveyed)

    expect((await stored(HOSTEL.key)).isSurveyed).toBe(false)
  })

  it('stops being surveyed whatever the entrances of the others', async () => {
    await own.entranceAt(50, 50)

    await update(HOSTEL.key, { ...hostels, isSurveyed: false })

    expect((await stored(HOSTEL.key)).isSurveyed).toBe(false)
  })

  it('leaves to the catalogue the names it gives, until they are changed', async () => {
    const hotel = await withScope(own.congregationId, tx => createOwnKind(tx, own.congregationId, HOTEL))
    const shown: OwnInput = {
      ...hostels,
      name: kindName(hotel),
      letter: 'H',
      entranceName: surveyedEntranceName(hotel),
      mode: 'Entrance',
    }

    await update('Hotel', shown)
    expect(await stored('Hotel')).toMatchObject({ name: null, entranceName: null })

    await update('Hotel', { ...shown, name: 'Hôtels et gîtes', entranceName: 'Gîte' })
    expect(await stored('Hotel')).toMatchObject({ name: 'Hôtels et gîtes', entranceName: 'Gîte' })
  })

  it('cannot be a built-in type, nor one of another congregation', async () => {
    const theirs = await create({ name: 'Fermes', letter: 'FE' }, other)

    await expect(update(Classical, hostels)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(update(theirs, hostels)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await stored(theirs, other)).name).toBe('Fermes')
  })
})

describe('changing how a type of the congregation is made', () => {
  it('gives its drawn zones the entrances of its own inside them', async () => {
    const territory = await own.territoryOf(HOSTEL.key)
    await own.save(territory.id, WEST)
    await own.setMode(HOSTEL.key, 'Entrance')
    const hostel = await own.entranceAt(50, 50, { own: HOSTEL.key })
    await own.entranceAt(60, 50)

    await update(HOSTEL.key, hostels)

    expect(await own.entrancesOf(territory.id)).toEqual([hostel])
    expect(await audits(AuditAction.TerritoryKindModeChanged)).toEqual([
      {
        actorId: ACTOR,
        entityId: (await stored(HOSTEL.key)).id,
        metadata: { key: HOSTEL.key, mode: { from: 'Entrance', to: 'Zone' } },
      },
    ])
  })

  it('keeps the zones and the entrances when made by entrance again', async () => {
    const territory = await own.territoryOf(HOSTEL.key)
    const hostel = await own.entranceAt(50, 50, { own: HOSTEL.key })
    await own.save(territory.id, WEST)

    await update(HOSTEL.key, { ...hostels, mode: 'Entrance' })

    expect((await stored(HOSTEL.key)).mode).toBe('Entrance')
    expect(await own.entrancesOf(territory.id)).toEqual([hostel])
    expect(await own.storedZone(territory.id)).toEqual([...WEST, WEST[0]])
  })

  it('starts the survey of a type that had none when made by entrance', async () => {
    const markets = { ...hostels, name: 'Marchés', letter: 'M', isSurveyed: false, entranceName: 'Marché' }

    await update(MARKET.key, { ...markets, mode: 'Entrance' })

    expect(await stored(MARKET.key)).toMatchObject({ mode: 'Entrance', isSurveyed: true, entranceName: 'Marché' })
  })

  it('needs a base map to start being made by zone, not to stay so', async () => {
    baseMap.present = false
    await update(HOSTEL.key, { ...hostels, durationDays: 50 })
    await own.setMode(HOSTEL.key, 'Entrance')

    await expect(update(HOSTEL.key, { ...hostels, durationDays: 70 })).rejects.toThrow(NoBaseMapError)

    expect(await stored(HOSTEL.key)).toMatchObject({ mode: 'Entrance', durationDays: 50 })
  })
})

describe('saving a built-in type', () => {
  it('writes its duration, its roles and its mode, and nothing the app decides', async () => {
    const elders = await role('elder')

    await updateBuiltIn(Commerces, { mode: 'Entrance', durationDays: 60, allowedRoleIds: [elders.id] })

    expect(await stored(Commerces)).toMatchObject({
      name: null,
      letter: 'C',
      isBuiltIn: true,
      mode: 'Entrance',
      durationDays: 60,
      allowedRoles: [{ roleId: elders.id }],
    })
    expect((await audits(AuditAction.TerritoryKindUpdated)).map(entry => entry.metadata)).toEqual([
      { key: Commerces, durationDays: { from: 120, to: 60 } },
    ])
    expect((await audits(AuditAction.TerritoryKindModeChanged)).map(entry => entry.metadata)).toEqual([
      { key: Commerces, mode: { from: 'Zone', to: 'Entrance' } },
    ])
  })

  it('leaves the other types as they were', async () => {
    const before = [await stored(Classical), await stored(HOSTEL.key)]

    await updateBuiltIn(Commerces, { mode: 'Entrance', durationDays: 60 })

    expect([await stored(Classical), await stored(HOSTEL.key)]).toEqual(before)
  })

  it('turns the Phone type on and off, and records only a change', async () => {
    const isOn = () =>
      withScope(own.congregationId, async tx => {
        const setting = await tx.setting.findFirst({
          where: { congregationId: own.congregationId, key: TerritorySettingKey.TerritoryTypePhoneActive },
        })
        return setting?.value
      })

    await updateBuiltIn(Phone, { isActive: true })
    expect(await isOn()).toBe('true')
    await updateBuiltIn(Phone, { isActive: true })
    await updateBuiltIn(Phone, { isActive: false })

    expect(await isOn()).toBe('false')
    expect((await audits(AuditAction.TerritorySettingsUpdated)).map(entry => entry.metadata)).toEqual([
      { phoneActive: true },
      { phoneActive: false },
    ])
  })
})

it('gives a letter asked for twice at once to one type only, and says who has it to the other', async () => {
  let second: Promise<unknown> = Promise.resolve()
  await withScope(own.congregationId, async tx => {
    await createTerritoryKind(tx, who(), { ...schools, name: 'Ports', letter: 'Q', entranceName: 'Port' })
    second = create({ name: 'Quais', letter: 'Q', entranceName: 'Quai' }).catch(error => error)
    await own.someoneWaits()
  })
  expect(await second).toBeInstanceOf(KindTakenError)
})
