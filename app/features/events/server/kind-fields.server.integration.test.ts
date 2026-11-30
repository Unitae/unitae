import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// An event kind's questions (spec D15, D59, D60) and each event's answers. Against the database, in a congregation of
// its own with the default kinds, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('./seed-templates.server')
const { createKindField, updateKindField, deleteKindField, orderKindFields } = await import('./kind-fields.server')
const { setEventFieldValues } = await import('./event-field-values.server')
const { kindFieldsOf, eventFieldValuesOf } = await import('./kind-fields.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Fixture {
  db: TransactionClient
  congregationId: number
  actorId: number
  kindId: number
  otherKindId: number
  eventId: number
  memberId: number
}

async function inCongregation(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `fields-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        const actorId = (
          await tx.userAccount.create({ data: { email: `a-${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await seedDefaultTemplates(db, congregationId, 'fr')
        const kindId = (await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })).id
        const otherKindId = (await tx.eventTemplate.findFirstOrThrow({ where: { key: 'weekend-meeting' } })).id
        const eventId = (
          await tx.event.create({
            data: {
              name: 'Réunion',
              startDate: new Date('2027-03-04T18:00:00Z'),
              endDate: new Date('2027-03-04T19:45:00Z'),
              templateId: kindId,
              congregationId,
            },
          })
        ).id
        const memberId = (await tx.member.create({ data: { firstname: 'Alain', lastname: 'DUBOIS', congregationId } }))
          .id
        await fn({ db, congregationId, actorId, kindId, otherKindId, eventId, memberId })
        throw new Rollback()
      },
      { timeout: 20_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('a kind’s questions', () => {
  it('adds them after the others, edits, reorders and removes them, and logs each change', async () => {
    await inCongregation(async ({ db, congregationId, actorId, kindId }) => {
      const lieu = await createKindField(db, kindId, { name: ' Lieu ', type: 'text' }, congregationId, actorId)
      const format = await createKindField(
        db,
        kindId,
        { name: 'Format', type: 'choice', options: ['Sur place', ' Hybride ', 'Sur place', ''] },
        congregationId,
        actorId,
      )
      expect(lieu).toMatchObject({ ok: true })
      expect(format).toMatchObject({ ok: true })
      expect(
        (await kindFieldsOf(db, kindId, congregationId)).map(f => [f.name, f.type, f.options, f.showOnDocuments]),
      ).toEqual([
        ['Lieu', 'text', [], true],
        ['Format', 'choice', ['Sur place', 'Hybride'], true],
      ])
      const ids = (await kindFieldsOf(db, kindId, congregationId)).map(f => f.id)
      expect(
        await updateKindField(db, ids[0], { name: 'Adresse', showOnDocuments: false }, congregationId, actorId),
      ).toEqual({ ok: true })
      expect(await orderKindFields(db, kindId, [ids[1], ids[0]], congregationId, actorId)).toEqual({ ok: true })
      expect((await kindFieldsOf(db, kindId, congregationId)).map(f => [f.name, f.showOnDocuments])).toEqual([
        ['Format', true],
        ['Adresse', false],
      ])
      expect(await deleteKindField(db, ids[1], congregationId, actorId)).toEqual({ ok: true })
      expect((await kindFieldsOf(db, kindId, congregationId)).map(f => f.name)).toEqual(['Adresse'])
      expect(
        await db.auditLog.count({
          where: { congregationId, action: 'event_template.fields.changed', entityId: kindId },
        }),
      ).toBe(5)
    })
  })

  it('refuses a question with no name, an unknown type, or a choice with no option', async () => {
    await inCongregation(async ({ db, congregationId, actorId, kindId }) => {
      expect(await createKindField(db, kindId, { name: '  ', type: 'text' }, congregationId, actorId)).toEqual({
        ok: false,
        reason: 'name',
      })
      expect(
        await createKindField(db, kindId, { name: 'X', type: 'number' as never }, congregationId, actorId),
      ).toEqual({ ok: false, reason: 'type' })
      expect(
        await createKindField(db, kindId, { name: 'Format', type: 'choice', options: [' '] }, congregationId, actorId),
      ).toEqual({ ok: false, reason: 'options' })
      expect(await kindFieldsOf(db, kindId, congregationId)).toEqual([])
    })
  })

  it('takes no question on the built-in kind, and finds nothing of another congregation', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const freeform = await db.eventTemplate.findFirstOrThrow({ where: { key: 'freeform', congregationId } })
      expect(await createKindField(db, freeform.id, { name: 'Lieu', type: 'text' }, congregationId, actorId)).toEqual({
        ok: false,
        reason: 'system',
      })
      expect(
        await createKindField(db, 2_000_000_000, { name: 'Lieu', type: 'text' }, congregationId, actorId),
      ).toBeNull()
      expect(await updateKindField(db, 2_000_000_000, { name: 'X' }, congregationId, actorId)).toBeNull()
      expect(await deleteKindField(db, 2_000_000_000, congregationId, actorId)).toBeNull()
    })
  })

  it('refuses an order that is not every question of the kind once', async () => {
    await inCongregation(async ({ db, congregationId, actorId, kindId }) => {
      await createKindField(db, kindId, { name: 'Lieu', type: 'text' }, congregationId, actorId)
      await createKindField(db, kindId, { name: 'Lien', type: 'link' }, congregationId, actorId)
      const [a] = (await kindFieldsOf(db, kindId, congregationId)).map(f => f.id)
      expect(await orderKindFields(db, kindId, [a], congregationId, actorId)).toEqual({ ok: false, reason: 'stale' })
      expect(await orderKindFields(db, kindId, [a, a], congregationId, actorId)).toEqual({ ok: false, reason: 'stale' })
    })
  })
})

describe('an event’s answers', () => {
  async function questions({ db, congregationId, actorId, kindId }: Fixture) {
    for (const field of [
      { name: 'Lieu', type: 'text' as const },
      { name: 'Note', type: 'longText' as const },
      { name: 'Format', type: 'choice' as const, options: ['Sur place', 'Hybride'] },
      { name: 'Lien', type: 'link' as const },
      { name: 'Jusqu’au', type: 'date' as const },
      { name: 'Contact', type: 'person' as const },
    ]) {
      await createKindField(db, kindId, field, congregationId, actorId)
    }
    return Object.fromEntries((await kindFieldsOf(db, kindId, congregationId)).map(f => [f.name, f.id]))
  }

  it('saves an answer per question, by its type, and drops an emptied one', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId, memberId } = fixture
      const q = await questions(fixture)
      expect(
        await setEventFieldValues(
          db,
          eventId,
          [
            { fieldId: q.Lieu, value: ' Salle du Royaume ' },
            { fieldId: q.Note, value: 'Clés\nchez Paul' },
            { fieldId: q.Format, value: 'Hybride' },
            { fieldId: q.Lien, value: 'https://zoom.us/j/1' },
            { fieldId: q['Jusqu’au'], value: '2027-04-01' },
            { fieldId: q.Contact, memberId },
          ],
          congregationId,
          actorId,
        ),
      ).toEqual({ ok: true })
      const read = await eventFieldValuesOf(db, eventId, congregationId)
      expect(read.map(v => [v.fieldId, v.value, v.memberId])).toEqual([
        [q.Lieu, 'Salle du Royaume', null],
        [q.Note, 'Clés\nchez Paul', null],
        [q.Format, 'Hybride', null],
        [q.Lien, 'https://zoom.us/j/1', null],
        [q['Jusqu’au'], '2027-04-01', null],
        [q.Contact, '', memberId],
      ])
      expect(
        await setEventFieldValues(db, eventId, [{ fieldId: q.Lieu, value: '  ' }], congregationId, actorId),
      ).toEqual({ ok: true })
      expect((await eventFieldValuesOf(db, eventId, congregationId)).map(v => v.fieldId)).not.toContain(q.Lieu)
      expect(
        await db.auditLog.count({ where: { congregationId, action: 'event.field_values.changed', entityId: eventId } }),
      ).toBe(2)
    })
  })

  it('writes and logs nothing when the answers hold what is saved', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId } = fixture
      const q = await questions(fixture)
      await setEventFieldValues(db, eventId, [{ fieldId: q.Lieu, value: 'Annexe' }], congregationId, actorId)
      await setEventFieldValues(db, eventId, [{ fieldId: q.Lieu, value: 'Annexe' }], congregationId, actorId)
      expect(await db.auditLog.count({ where: { congregationId, action: 'event.field_values.changed' } })).toBe(1)
    })
  })

  it('refuses an answer its question cannot take, saving none of the batch', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId, otherKindId } = fixture
      const q = await questions(fixture)
      const other = await db.eventKindField.create({
        data: { eventKindId: otherKindId, name: 'Autre', type: 'text', congregationId },
      })
      for (const bad of [
        { fieldId: q.Format, value: 'Visio' },
        { fieldId: q.Lien, value: 'javascript:alert(1)' },
        { fieldId: q['Jusqu’au'], value: '2027-02-30' },
        // No member of the congregation (RLS hides another's, which reads the same).
        { fieldId: q.Contact, memberId: 2_000_000_000 },
        { fieldId: q.Lieu, value: 'x'.repeat(501) },
        { fieldId: other.id, value: 'x' },
      ]) {
        expect(
          await setEventFieldValues(
            db,
            eventId,
            [{ fieldId: q.Note, value: 'gardée ?' }, bad],
            congregationId,
            actorId,
          ),
        ).toMatchObject({ ok: false, fieldId: bad.fieldId })
      }
      expect(await eventFieldValuesOf(db, eventId, congregationId)).toEqual([])
    })
  })

  it('loses a question’s answers with the question, and finds nothing for an event of another congregation', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId } = fixture
      const q = await questions(fixture)
      await setEventFieldValues(db, eventId, [{ fieldId: q.Lieu, value: 'Annexe' }], congregationId, actorId)
      await deleteKindField(db, q.Lieu, congregationId, actorId)
      expect(await eventFieldValuesOf(db, eventId, congregationId)).toEqual([])
      expect(await setEventFieldValues(db, 2_000_000_000, [], congregationId, actorId)).toBeNull()
    })
  })
})
