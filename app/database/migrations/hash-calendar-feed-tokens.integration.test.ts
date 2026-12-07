import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { hashToken } from '~/shared/auth/crypto.server'

// 20261224090000_hash_calendar_feed_tokens: a stored feed token becomes its SHA-256. The link a person already has
// keeps working, because its raw token hashes to the stored value. The file runs as the schema owner, inside a
// fixture rolled back, twice, to prove a second run changes nothing.

const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 2, connectionTimeoutMillis: 5000 }),
})

const SQL = readFileSync(join(import.meta.dirname, '20261224090000_hash_calendar_feed_tokens', 'migration.sql'), 'utf8')
const STATEMENTS = SQL.replace(/^--.*$/gm, '')
  .split(';')
  .map(statement => statement.trim())
  .filter(statement => statement.length > 0)

// A raw token: 32 random bytes in base64url, 43 characters. A stored hash: 64 hex characters.
const RAW_TOKEN = Buffer.alloc(32, 7).toString('base64url')
const ALREADY_HASHED = 'c'.repeat(64)
const SINGLE_STATEMENT_PATTERN = /WHERE length\("token"\) = 43/

class Rollback extends Error {}

interface Snapshot {
  raw: string
  hashed: string
}

async function fixture(): Promise<{ first: Snapshot; second: Snapshot }> {
  let captured: { first: Snapshot; second: Snapshot } | undefined
  const stamp = Date.now()
  await owner
    .$transaction(async tx => {
      const congregation = await tx.congregation.create({
        data: { name: `Feed hash ${stamp}`, slug: `feed-hash-${stamp}`, active: true },
      })
      const account = (key: string) =>
        tx.userAccount.create({
          data: {
            email: `${key}-${stamp}@feed-hash.test`,
            password: 'x',
            firstname: 'Ana',
            lastname: 'Martin',
            active: true,
            congregationId: congregation.id,
          },
        })
      const raw = await account('raw')
      const hashed = await account('hashed')
      await tx.calendarFeedToken.create({ data: { token: RAW_TOKEN, userId: raw.id } })
      await tx.calendarFeedToken.create({ data: { token: ALREADY_HASHED, userId: hashed.id } })

      const read = async (): Promise<Snapshot> => {
        const rows = await tx.calendarFeedToken.findMany({
          where: { userId: { in: [raw.id, hashed.id] } },
          select: { userId: true, token: true },
        })
        return {
          raw: rows.find(row => row.userId === raw.id)?.token ?? '',
          hashed: rows.find(row => row.userId === hashed.id)?.token ?? '',
        }
      }

      for (const statement of STATEMENTS) await tx.$executeRawUnsafe(statement)
      const first = await read()
      for (const statement of STATEMENTS) await tx.$executeRawUnsafe(statement)
      const second = await read()

      captured = { first, second }
      throw new Rollback()
    })
    .catch(error => {
      if (!(error instanceof Rollback)) throw error
    })
  if (captured == null) throw new Error('fixture not captured')
  return captured
}

const shared = fixture()

afterAll(async () => {
  await owner.$disconnect()
})

describe('hash-calendar-feed-tokens', () => {
  it('stores the SHA-256 of a raw feed token, the value a link’s token is looked up by', async () => {
    const { first } = await shared
    // The lookup hashes a presented token with hashToken: the migration must store what that lookup computes.
    expect(first.raw).toBe(hashToken(RAW_TOKEN))
    expect(first.raw).toHaveLength(64)
  })

  it('leaves a value that is already a hash alone', async () => {
    const { first } = await shared
    expect(first.hashed).toBe(ALREADY_HASHED)
  })

  it('changes nothing on a second run', async () => {
    const { first, second } = await shared
    expect(second).toEqual(first)
  })

  it('ships one statement per concern, the hash of the raw form only', () => {
    expect(STATEMENTS).toHaveLength(1)
    expect(STATEMENTS[0]).toMatch(SINGLE_STATEMENT_PATTERN)
  })
})
