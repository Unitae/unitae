import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// Runs against DB_URL rather than DB_RUNTIME_URL: a migration executes as the schema owner. Everything runs inside a
// transaction that is rolled back, so the shared database keeps nothing of the fixture.

const adapter = new PrismaPg({
  connectionString: process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const MIGRATION_SQL = resolve(import.meta.dirname, '20261224120000_backfill_event_format', 'migration.sql')

/** The real migration file, split into statements: the test runs what ships, never a paraphrase of it. */
function migrationStatements(): string[] {
  return readFileSync(MIGRATION_SQL, 'utf8')
    .split('\n')
    .filter(line => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map(statement => statement.trim())
    .filter(statement => statement.length > 0)
}

const STARTS_WITH_NORMALISED = /^WITH normalised AS/
const ENDS_WITH_UPDATE = /UPDATE "Event" ev[\s\S]*AND ev\."format" IS NULL$/

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Captured {
  formats: Record<string, string | null>
  contentChanged: Record<string, boolean>
  afterSecondRun: Record<string, string | null>
  fieldCount: number
  answerCount: number
}

/** The fixture: one kind with a « Format » question and one with none, meetings answering each way. */
async function runOverFixture(): Promise<Captured> {
  let captured: Captured | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `fmt-backfill-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregation = await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })
        const congregationId = congregation.id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const kind = await tx.eventTemplate.create({ data: { name: 'Réunion', key: `${stamp}-kind`, congregationId } })
        const other = await tx.eventTemplate.create({ data: { name: 'Autre', key: `${stamp}-other`, congregationId } })
        // A kind asking no « Format » question at all.
        const bare = await tx.eventTemplate.create({ data: { name: 'Nu', key: `${stamp}-bare`, congregationId } })
        const format = await tx.eventKindField.create({
          data: { eventKindId: kind.id, name: 'Format', type: 'choice', options: [], congregationId },
        })
        const place = await tx.eventKindField.create({
          data: { eventKindId: kind.id, name: 'Lieu', type: 'text', congregationId },
        })
        // A kind with a « Format » question of its own, read only for its own meetings.
        const otherFormat = await tx.eventKindField.create({
          data: { eventKindId: other.id, name: 'Format', type: 'text', congregationId },
        })

        const start = new Date('2026-01-01T19:00:00Z')
        const end = new Date('2026-01-01T21:00:00Z')
        const meeting = async (label: string, templateId: number, format: 'Remote' | null = null) => {
          const made = await tx.event.create({
            data: { name: label, startDate: start, endDate: end, templateId, format, congregationId },
          })
          return made.id
        }
        const answer = (eventId: number, fieldId: number, value: string) =>
          tx.eventFieldValue.create({ data: { eventId, fieldId, value, congregationId } })

        const presentiel = await meeting('presentiel', kind.id)
        await answer(presentiel, format.id, '  Présentiel ')
        const surPlace = await meeting('sur place', kind.id)
        await answer(surPlace, format.id, 'SUR PLACE')
        const enPresentiel = await meeting('en présentiel', kind.id)
        await answer(enPresentiel, format.id, 'En présentiel')
        const hybride = await meeting('hybride', kind.id)
        await answer(hybride, format.id, 'Hybride')
        const zoom = await meeting('zoom', kind.id)
        await answer(zoom, format.id, 'zoom')
        const visio = await meeting('visio', kind.id)
        await answer(visio, format.id, 'Visioconférence')
        const enLigne = await meeting('en ligne', kind.id)
        await answer(enLigne, format.id, 'En ligne')
        const distanciel = await meeting('distanciel', kind.id)
        await answer(distanciel, format.id, 'Distanciel')
        // Unknown: stays unset.
        const unknown = await meeting('inconnu', kind.id)
        await answer(unknown, format.id, 'Au jardin')
        // Only the « Format » question counts: another question's answer is not read.
        const otherQuestion = await meeting('autre question', kind.id)
        await answer(otherQuestion, place.id, 'Zoom')
        // A meeting of a kind with no « Format » question of its own: not read.
        const noQuestion = await meeting('sans question', bare.id)
        // Of a kind whose « Format » question is a text answer of its own: this kind's meetings are its to read.
        const ownText = await meeting('texte', other.id)
        await answer(ownText, otherFormat.id, 'Hybride')
        // Already holding a format: kept, whatever the answer says.
        const kept = await meeting('gardée', kind.id, 'Remote')
        await answer(kept, format.id, 'Hybride')

        const ids = {
          presentiel,
          surPlace,
          enPresentiel,
          hybride,
          zoom,
          visio,
          enLigne,
          distanciel,
          unknown,
          otherQuestion,
          noQuestion,
          ownText,
          kept,
        }
        // Answering fired the content trigger: the meetings start untouched, as the job leaves them.
        await tx.event.updateMany({ where: { congregationId }, data: { contentChangedAt: null } })
        const statements = migrationStatements()
        for (const statement of statements) await tx.$executeRawUnsafe(statement)
        const read = async () => {
          const rows = await tx.event.findMany({
            where: { id: { in: Object.values(ids) } },
            select: { id: true, format: true, contentChangedAt: true },
          })
          return new Map(rows.map(row => [row.id, row]))
        }
        const afterOnce = await read()
        // Twice: the second run changes nothing.
        for (const statement of statements) await tx.$executeRawUnsafe(statement)
        const afterTwice = await read()

        const formats: Record<string, string | null> = {}
        const contentChanged: Record<string, boolean> = {}
        const afterSecondRun: Record<string, string | null> = {}
        for (const [name, id] of Object.entries(ids)) {
          formats[name] = afterOnce.get(id)?.format ?? null
          contentChanged[name] = afterOnce.get(id)?.contentChangedAt != null
          afterSecondRun[name] = afterTwice.get(id)?.format ?? null
        }
        captured = {
          formats,
          contentChanged,
          afterSecondRun,
          fieldCount: await tx.eventKindField.count({ where: { congregationId, name: 'Format' } }),
          answerCount: await tx.eventFieldValue.count({ where: { congregationId } }),
        }
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  if (captured == null) throw new Error('fixture did not run')
  return captured
}

let memo: Promise<Captured> | undefined
const snapshot = () => {
  memo ??= runOverFixture()
  return memo
}

describe('the event format backfill', () => {
  it('maps each known « Format » answer, whatever its case, accents or spaces', async () => {
    const o = await snapshot()
    expect(o.formats).toMatchObject({
      presentiel: 'OnSite',
      surPlace: 'OnSite',
      enPresentiel: 'OnSite',
      hybride: 'Hybrid',
      zoom: 'Remote',
      visio: 'Remote',
      enLigne: 'Remote',
      distanciel: 'Remote',
    })
  })

  it('leaves unset a meeting whose answer maps to nothing, or whose other question answers', async () => {
    const o = await snapshot()
    expect(o.formats.unknown).toBeNull()
    expect(o.formats.otherQuestion).toBeNull()
  })

  it('leaves unset a meeting of a kind with no « Format » question, and reads its own kind’s question only', async () => {
    const o = await snapshot()
    expect(o.formats.noQuestion).toBeNull()
    expect(o.formats.ownText).toBe('Hybrid')
  })

  it('keeps a format a meeting already holds', async () => {
    const o = await snapshot()
    expect(o.formats.kept).toBe('Remote')
  })

  it('does not touch contentChangedAt: a backfilled meeting stays untouched', async () => {
    const o = await snapshot()
    expect(Object.values(o.contentChanged).some(changed => changed)).toBe(false)
  })

  it('is idempotent: a second run changes no format', async () => {
    const o = await snapshot()
    expect(o.afterSecondRun).toEqual(o.formats)
  })

  it('deletes no question and no answer', async () => {
    const o = await snapshot()
    expect(o.fieldCount).toBe(2)
    expect(o.answerCount).toBe(12)
  })

  it('ships a statement per step, the update last', () => {
    const statements = migrationStatements()
    expect(statements).toHaveLength(1)
    expect(statements[0]).toMatch(STARTS_WITH_NORMALISED)
    expect(statements[0]).toMatch(ENDS_WITH_UPDATE)
  })
})
