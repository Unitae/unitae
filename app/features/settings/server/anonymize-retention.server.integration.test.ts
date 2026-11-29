import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// The retention sweep runs a congregation's leavers in one transaction: one whose anonymization fails on a statement
// must not abort it, or every later leaver is « skipped » and the commit discards the ones already done, while the
// audit log says they were. Two leavers past the window; the database refuses the first (a trigger made inside the
// transaction, as the schema's owner: RLS is not what this tests), rolled back.

const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 1, connectionTimeoutMillis: 5000 }),
})

const { autoAnonymizeRetentionCandidates } = await import('./anonymize-retention.server')

class Rollback extends Error {}

afterAll(async () => {
  await owner.$disconnect()
})

interface Read {
  result: { anonymized: number; skipped: number } | string
  /** Whether each leaver is anonymized afterwards, the refused one first. */
  anonymized: [boolean, boolean]
  /** The transaction still answers, so its commit keeps what was done. */
  usable: boolean
}

async function run(): Promise<Read> {
  let out: Read | undefined
  try {
    await owner.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `retention-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const now = new Date('2099-06-01T03:00:00Z')
        const leftAt = new Date('2098-01-01T00:00:00Z')
        const leaver = async (firstname: string) =>
          (await tx.member.create({ data: { firstname, lastname: 'TEST', leftAt, congregationId } })).id
        // The refused one comes first, so the other runs after the failure.
        const refused = await leaver('Anne')
        const other = await leaver('Bruno')
        await tx.$executeRawUnsafe(`CREATE FUNCTION "refuse_annes_anonymization"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NEW."id" = ${String(refused)} AND NEW."anonymizedAt" IS NOT NULL THEN RAISE EXCEPTION 'refused'; END IF;
            RETURN NEW;
          END $$`)
        await tx.$executeRawUnsafe(`CREATE TRIGGER "refuse_annes_anonymization" BEFORE UPDATE ON "Member"
          FOR EACH ROW EXECUTE FUNCTION "refuse_annes_anonymization"()`)

        const result = await autoAnonymizeRetentionCandidates(tx, congregationId, 6, now, 0).catch(
          (error: unknown) => `rejected: ${String(error)}`,
        )
        const usable = await tx.$queryRawUnsafe('SELECT 1').then(
          () => true,
          () => false,
        )
        const done = async (id: number) =>
          usable && (await tx.member.findFirstOrThrow({ where: { id } })).anonymizedAt != null
        out = { result, anonymized: [await done(refused), await done(other)], usable }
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

describe('autoAnonymizeRetentionCandidates', () => {
  it('skips a leaver whose anonymization fails, and keeps the others anonymized', async () => {
    expect(await run()).toEqual({ result: { anonymized: 1, skipped: 1 }, anonymized: [false, true], usable: true })
  })
})
