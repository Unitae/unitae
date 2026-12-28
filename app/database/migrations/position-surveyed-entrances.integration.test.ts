import { readFileSync } from 'node:fs'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'

// The shipped file, run as the schema owner (DB_URL) on a fixture that is rolled back.
const adapter = new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 })
const testDb = new PrismaClient({ adapter })
const COMMENT = /^--.*$/gm
const migration = readFileSync(
  new URL('./20270103090000_position_surveyed_entrances/migration.sql', import.meta.url),
  'utf8',
).replace(COMMENT, '')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function positionsAfter(runs: number) {
  const found: Record<string, (number | null)[]> = {}
  await testDb
    .$transaction(async tx => {
      const stamp = `position-entrances-${Date.now()}-${runs}`
      const { id: congregationId } = await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })
      const building = (number: string, latitude: number | null, longitude: number | null) =>
        tx.building.create({ data: { number, street: 'Rue', zip: '69001', latitude, longitude, congregationId } })
      const buildings = [await building('1', 45, 4), await building('2', 47, 6), await building('3', null, null)]
      const entrance = (name: string, of: number[], latitude: number | null = null, longitude: number | null = null) =>
        tx.buildingEntrance.create({
          data: {
            kind: EntranceKind.Commerce,
            notes: name,
            latitude,
            longitude,
            congregationId,
            buildings: { connect: of.map(index => ({ id: buildings[index].id })) },
          },
        })
      await entrance('one building', [0])
      await entrance('shared, one building not placed', [0, 1, 2])
      await entrance('already placed', [0], 10, 11)
      await entrance('building not placed', [2])
      await entrance('no building', [])

      for (let run = 0; run < runs; run++) await tx.$executeRawUnsafe(migration)

      const rows = await tx.buildingEntrance.findMany({ where: { congregationId }, orderBy: { id: 'asc' } })
      for (const row of rows) found[row.notes] = [row.latitude, row.longitude]
      throw new Rollback()
    })
    .catch(error => {
      if (!(error instanceof Rollback)) throw error
    })
  return found
}

const EXPECTED = {
  'one building': [45, 4],
  'shared, one building not placed': [46, 5],
  'already placed': [10, 11],
  'building not placed': [null, null],
  'no building': [null, null],
}

describe('the position of surveyed entrances', () => {
  it('is filled from their buildings, and only where it was missing', async () => {
    expect(await positionsAfter(1)).toEqual(EXPECTED)
  })

  it('is the same when the file runs twice', async () => {
    expect(await positionsAfter(2)).toEqual(EXPECTED)
  })
})
