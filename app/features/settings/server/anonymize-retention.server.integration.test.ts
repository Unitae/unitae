import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// The retention sweep runs a congregation's leavers in one transaction: one whose anonymization fails on a statement
// must not abort it, or every later leaver is « skipped » and the commit discards the ones already done, while the
// audit log says they were. Three leavers past the window, each with a phone and an entry on our speakers' list; the
// database refuses the middle one, at either step of hers (a trigger made inside the transaction, as the schema's
// owner: RLS is not what this tests), rolled back.

// What the audit log is told: a leaver it calls anonymized must be one the sweep kept anonymized.
const { audited } = vi.hoisted(() => ({ audited: [] as { action: string; entityId?: number | null }[] }))
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: (entry: { action: string; entityId?: number | null }) => {
    audited.push({ action: entry.action, entityId: entry.entityId })
  },
}))

const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 1, connectionTimeoutMillis: 5000 }),
})

const { autoAnonymizeRetentionCandidates } = await import('./anonymize-retention.server')

class Rollback extends Error {}

beforeEach(() => {
  audited.length = 0
})

afterAll(async () => {
  await owner.$disconnect()
})

/** What a reader sees of a leaver afterwards: their name and phone, and whether they are still on our speakers' list. */
interface Leaver {
  name: string
  phone: string
  onOurList: boolean
}

interface Read {
  result: { anonymized: number; skipped: number } | string
  /** Claire, Anne (refused), Bruno, in the sweep's order. */
  leavers: Leaver[]
  /** The transaction still answers, so its commit keeps what was done. */
  usable: boolean
  /** The leavers the audit log was told were anonymized, by name. */
  auditedAnonymized: string[]
}

/** `refuse`: the step of Anne's the database refuses, her speaker entry's removal or her record's anonymization. */
async function run(refuse: 'speaker' | 'record'): Promise<Read> {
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
        const leaver = async (firstname: string, phone: string) => {
          const id = (await tx.member.create({ data: { firstname, lastname: 'TEST', phone, leftAt, congregationId } }))
            .id
          await tx.ourSpeaker.create({ data: { memberId: id, onList: true, congregationId } })
          return id
        }
        // In the sweep's order (by id): one done before the refused one, one after.
        const ids = [await leaver('Claire', '0601'), await leaver('Anne', '0602'), await leaver('Bruno', '0603')]
        const anne = String(ids[1])
        const trigger =
          refuse === 'speaker'
            ? { table: 'OurSpeaker', when: 'BEFORE DELETE', test: `OLD."memberId" = ${anne}`, returns: 'OLD' }
            : {
                table: 'Member',
                when: 'BEFORE UPDATE',
                test: `NEW."id" = ${anne} AND NEW."anonymizedAt" IS NOT NULL`,
                returns: 'NEW',
              }
        await tx.$executeRawUnsafe(`CREATE FUNCTION "refuse_anne"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF ${trigger.test} THEN RAISE EXCEPTION 'refused'; END IF;
            RETURN ${trigger.returns};
          END $$`)
        await tx.$executeRawUnsafe(`CREATE TRIGGER "refuse_anne" ${trigger.when} ON "${trigger.table}"
          FOR EACH ROW EXECUTE FUNCTION "refuse_anne"()`)

        const result = await autoAnonymizeRetentionCandidates(tx, congregationId, 6, now, 0).catch(
          (error: unknown) => `rejected: ${String(error)}`,
        )
        const usable = await tx.$queryRawUnsafe('SELECT 1').then(
          () => true,
          () => false,
        )
        const seen = async (id: number): Promise<Leaver> => {
          const member = await tx.member.findFirstOrThrow({ where: { id }, include: { ourSpeaker: true } })
          return { name: member.firstname, phone: member.phone ?? '', onOurList: member.ourSpeaker != null }
        }
        const names = new Map(ids.map((id, index) => [id, ['Claire', 'Anne', 'Bruno'][index] as string]))
        out = {
          result,
          leavers: usable ? await Promise.all(ids.map(seen)) : [],
          usable,
          auditedAnonymized: audited
            .filter(entry => entry.action === 'user.anonymized')
            .map(entry => names.get(entry.entityId ?? -1) ?? '?'),
        }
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

const GONE = { name: 'Utilisateur', phone: '', onOurList: false }

describe('autoAnonymizeRetentionCandidates', () => {
  it.each(['speaker', 'record'] as const)(
    'skips a leaver whose %s step fails, untouched, and keeps the leavers before and after anonymized',
    async refuse => {
      expect(await run(refuse)).toEqual({
        result: { anonymized: 2, skipped: 1 },
        leavers: [GONE, { name: 'Anne', phone: '0602', onOurList: true }, GONE],
        usable: true,
        // Anne's speaker entry goes before her record: refused there, she is never called anonymized.
        auditedAnonymized: ['Claire', 'Bruno'],
      })
    },
  )

  // Marked as left before the app refused it: the group cannot be without an overseer, and nobody was told to choose one.
  it('anonymizes a leaver who is still a group’s overseer, and keeps the group', async () => {
    let read: unknown
    await owner
      .$transaction(async raw => {
        const tx = raw as unknown as TransactionClient
        const slug = `retention-overseer-${process.pid}`
        const congregationId = (await tx.congregation.create({ data: { name: slug, slug, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const leftAt = new Date('2098-01-01T00:00:00Z')
        const { id } = await tx.member.create({
          data: { firstname: 'Paul', lastname: 'TEST', phone: '0604', leftAt, congregationId },
        })
        const group = await tx.publisherGroup.create({
          data: { name: 'Centre', adress: '', responsibleId: id, congregationId },
        })

        const result = await autoAnonymizeRetentionCandidates(
          tx,
          congregationId,
          6,
          new Date('2099-06-01T03:00:00Z'),
          0,
        )
        const after = await tx.publisherGroup.findFirstOrThrow({
          where: { id: group.id },
          select: { name: true, responsible: { select: { firstname: true, phone: true, anonymizedAt: true } } },
        })
        read = { result, after }
        throw new Rollback()
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error
      })

    expect(read).toEqual({
      result: { anonymized: 1, skipped: 0 },
      after: {
        name: 'Centre',
        responsible: { firstname: 'Utilisateur', phone: '', anonymizedAt: expect.any(Date) },
      },
    })
  })
})
