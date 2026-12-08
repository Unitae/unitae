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
const UPDATES_EVENTS = /UPDATE "Event" ev[\s\S]*AND ev\."format" IS NULL$/
const UPDATES_RULES = /UPDATE "RecurrenceRule" r[\s\S]*AND r\."format" IS NULL$/

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Captured {
  formats: Record<string, string | null>
  ruleFormats: Record<string, string | null>
  contentChanged: Record<string, boolean>
  afterSecondRun: Record<string, string | null>
  afterSecondRunRules: Record<string, string | null>
  fieldCount: number
  answerCount: number
}

/** The fixture: one kind with a « Format » question and one with none, meetings answering each way, and repetitions. */
async function runOverFixture(statements: string[] = migrationStatements()): Promise<Captured> {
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
        // A meeting of a kind with no « Format » question at all: not read.
        const noQuestion = await meeting('sans question', bare.id)
        // Of a kind whose « Format » question is a text answer of its own: this kind's meetings are its to read.
        const ownText = await meeting('texte', other.id)
        await answer(ownText, otherFormat.id, 'Hybride')
        // Already holding a format: kept, whatever the answer says.
        const kept = await meeting('gardée', kind.id, 'Remote')
        await answer(kept, format.id, 'Hybride')

        // Repetitions: a repetition takes the one format all its mapped meetings agree on, or none.
        const rule = (weekDay: number) =>
          tx.recurrenceRule.create({
            data: {
              eventKindId: kind.id,
              weekDay,
              startTime: '09:30',
              endTime: '11:00',
              validFrom: '2026-01-01',
              congregationId,
            },
          })
        const ruled = async (label: string, ruleId: number, day: string, value: string | null) => {
          const made = await tx.event.create({
            data: {
              name: label,
              startDate: start,
              endDate: end,
              templateId: kind.id,
              recurrenceRuleId: ruleId,
              occurrenceDay: day,
              congregationId,
            },
          })
          if (value != null) await answer(made.id, format.id, value)
          return made.id
        }
        // Agreeing: two remote answers, spelled differently, and a meeting with no answer, which does not count.
        const agreeing = await rule(1)
        const agreeingA = await ruled('accord a', agreeing.id, '2026-02-02', 'Zoom')
        const agreeingB = await ruled('accord b', agreeing.id, '2026-02-09', 'Distanciel')
        await ruled('accord sans réponse', agreeing.id, '2026-02-16', null)
        // Disagreeing: a hybrid answer and a remote one.
        const disagreeing = await rule(2)
        await ruled('désaccord a', disagreeing.id, '2026-02-03', 'Hybride')
        await ruled('désaccord b', disagreeing.id, '2026-02-10', 'Zoom')
        // Only an unknown answer: nothing maps.
        const unmapped = await rule(3)
        await ruled('inconnu', unmapped.id, '2026-02-04', 'Au jardin')
        // No meeting at all.
        const empty = await rule(4)
        // Only the mapped meetings count: one on site, and one with no answer.
        const onSite = await rule(5)
        await ruled('présentiel', onSite.id, '2026-02-05', 'Présentiel')
        await ruled('sans réponse', onSite.id, '2026-02-12', null)
        // Already holding a format: kept, whatever its meetings say.
        const keptRule = await tx.recurrenceRule.create({
          data: {
            eventKindId: kind.id,
            weekDay: 6,
            startTime: '09:30',
            endTime: '11:00',
            validFrom: '2026-01-01',
            format: 'Hybrid',
            congregationId,
          },
        })
        await ruled('gardée de règle', keptRule.id, '2026-02-06', 'Zoom')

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
          agreeingA,
          agreeingB,
        }
        const rules = {
          agreeing: agreeing.id,
          disagreeing: disagreeing.id,
          unmapped: unmapped.id,
          empty: empty.id,
          onSite: onSite.id,
          keptRule: keptRule.id,
        }

        // Answering fired the content trigger: the meetings start untouched, as the job leaves them.
        await tx.event.updateMany({ where: { congregationId }, data: { contentChangedAt: null } })
        for (const statement of statements) await tx.$executeRawUnsafe(statement)
        const readEvents = async () =>
          new Map(
            (
              await tx.event.findMany({
                where: { id: { in: Object.values(ids) } },
                select: { id: true, format: true, contentChangedAt: true },
              })
            ).map(row => [row.id, row]),
          )
        const readRules = async () =>
          new Map(
            (
              await tx.recurrenceRule.findMany({
                where: { id: { in: Object.values(rules) } },
                select: { id: true, format: true },
              })
            ).map(row => [row.id, row.format]),
          )
        const eventsOnce = await readEvents()
        const rulesOnce = await readRules()
        // Twice: the second run changes nothing.
        for (const statement of statements) await tx.$executeRawUnsafe(statement)
        const eventsTwice = await readEvents()
        const rulesTwice = await readRules()

        const formats: Record<string, string | null> = {}
        const contentChanged: Record<string, boolean> = {}
        const afterSecondRun: Record<string, string | null> = {}
        for (const [name, id] of Object.entries(ids)) {
          formats[name] = eventsOnce.get(id)?.format ?? null
          contentChanged[name] = eventsOnce.get(id)?.contentChangedAt != null
          afterSecondRun[name] = eventsTwice.get(id)?.format ?? null
        }
        const ruleFormats: Record<string, string | null> = {}
        const afterSecondRunRules: Record<string, string | null> = {}
        for (const [name, id] of Object.entries(rules)) {
          ruleFormats[name] = rulesOnce.get(id) ?? null
          afterSecondRunRules[name] = rulesTwice.get(id) ?? null
        }
        captured = {
          formats,
          ruleFormats,
          contentChanged,
          afterSecondRun,
          afterSecondRunRules,
          fieldCount: await tx.eventKindField.count({ where: { congregationId, name: 'Format' } }),
          // The fixture's twelve answers, then six for the repetitions' meetings.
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

  it('gives a repetition the format all its mapped meetings agree on, ignoring the meetings with no mapped answer', async () => {
    const o = await snapshot()
    expect(o.ruleFormats.agreeing).toBe('Remote')
    expect(o.ruleFormats.onSite).toBe('OnSite')
  })

  it('keeps a repetition’s format, whatever its meetings say', async () => {
    const o = await snapshot()
    expect(o.ruleFormats.keptRule).toBe('Hybrid')
  })

  it('leaves unset a repetition whose meetings disagree', async () => {
    const o = await snapshot()
    expect(o.ruleFormats.disagreeing).toBeNull()
    expect(o.formats.agreeingA).toBe('Remote')
  })

  it('leaves unset a repetition with no mapped meeting, or with no meeting at all', async () => {
    const o = await snapshot()
    expect(o.ruleFormats.unmapped).toBeNull()
    expect(o.ruleFormats.empty).toBeNull()
  })

  it('does not touch contentChangedAt: a backfilled meeting stays untouched', async () => {
    const o = await snapshot()
    expect(Object.values(o.contentChanged).some(changed => changed)).toBe(false)
  })

  it('is idempotent: a second run changes no format, of a meeting or of a repetition', async () => {
    const o = await snapshot()
    expect(o.afterSecondRun).toEqual(o.formats)
    expect(o.afterSecondRunRules).toEqual(o.ruleFormats)
  })

  it('deletes no question and no answer', async () => {
    const o = await snapshot()
    expect(o.fieldCount).toBe(2)
    expect(o.answerCount).toBe(19)
  })

  it('ships one statement for the meetings and one for the repetitions, each guarded to what it may set', () => {
    const statements = migrationStatements()
    expect(statements).toHaveLength(2)
    expect(statements[0]).toMatch(STARTS_WITH_NORMALISED)
    expect(statements[0]).toMatch(UPDATES_EVENTS)
    expect(statements[1]).toMatch(STARTS_WITH_NORMALISED)
    expect(statements[1]).toMatch(UPDATES_RULES)
  })
})
