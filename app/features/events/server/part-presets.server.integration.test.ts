import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// Two managers create a same-named part type at once: the loser's insert hits the unique key, and createPartPreset
// retries with the keys read again. The retry must run in a transaction still usable, or the manager gets a 500
// instead of the recovery. The winner is a trigger made inside the transaction, as the schema's owner (RLS is not what
// this tests): it puts a part type with the same key in first, on the first insert only (a sequence counts them, which
// no rollback undoes). The retry's savepoint undoes that winner with the attempt, so the retry finds the key free: what
// this pins is that it runs at all. Rolled back.

const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 1, connectionTimeoutMillis: 5000 }),
})

const { createPartPreset } = await import('./part-presets.server')

class Rollback extends Error {}

afterAll(async () => {
  await owner.$disconnect()
})

interface Read {
  created: string
  keys: string[]
  /** Inserts the trigger saw: the first, the winner's own, the retry. */
  inserts: number | null
}

async function run(): Promise<Read> {
  let out: Read | undefined
  try {
    await owner.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `preset-race-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await tx.$executeRawUnsafe('CREATE SEQUENCE "race_inserts"')
        await tx.$executeRawUnsafe(`CREATE FUNCTION "win_the_race"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            -- The first insert only: the winner's own, which fires this again, is the second and passes.
            IF nextval('race_inserts') = 1 THEN
              INSERT INTO "PartPreset" ("key", "name", "congregationId", "updatedAt")
                VALUES (NEW."key", NEW."name", NEW."congregationId", CURRENT_TIMESTAMP);
            END IF;
            RETURN NEW;
          END $$`)
        await tx.$executeRawUnsafe(`CREATE TRIGGER "win_the_race" BEFORE INSERT ON "PartPreset"
          FOR EACH ROW EXECUTE FUNCTION "win_the_race"()`)

        const created = await createPartPreset(tx, { name: 'Témoignage' } as never, congregationId, actorId).then(
          preset => preset.key,
          (error: unknown) => `rejected: ${error instanceof Error ? error.message.split('\n').at(-1) : String(error)}`,
        )
        const keys = await tx.partPreset
          .findMany({ where: { congregationId }, select: { key: true }, orderBy: { id: 'asc' } })
          .then(
            rows => rows.map(row => row.key),
            () => ['transaction aborted'],
          )
        const inserts = await tx
          .$queryRawUnsafe<{ n: number }[]>('SELECT last_value::int AS n FROM "race_inserts"')
          .then(
            rows => rows[0]?.n ?? null,
            () => null,
          )
        out = { created, keys, inserts }
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

describe('createPartPreset', () => {
  it('recovers from a same-named part type created at the same moment, instead of failing', async () => {
    // The race happened (three inserts: the first, the winner's, the retry), and the retry made the part type. Its key is
    // the plain one: the savepoint undid the simulated winner with the first attempt (a real one would stay, and the
    // retry take the next key). A failed retry reads « rejected: … », an aborted transaction no keys at all.
    expect(await run()).toEqual({ created: 'temoignage', keys: ['temoignage'], inserts: 3 })
  })
})
