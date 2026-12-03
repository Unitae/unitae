import { afterAll, describe, expect, it } from 'vitest'
import { disconnect, inCongregation } from './kind-fields.test-fixture'

// An event kind's questions (spec D15, D59, D60). Against the database, in a congregation of its own, rolled back.

const { createKindField, updateKindField, deleteKindField, orderKindFields } = await import('./kind-fields.server')
const { kindFieldsOf } = await import('./kind-fields.queries')
const { setEventFieldValues } = await import('./event-field-values.server')
const { duplicateTemplate } = await import('./duplicate-template.server')

afterAll(disconnect)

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
        await updateKindField(db, kindId, ids[0], { name: 'Adresse', showOnDocuments: false }, congregationId, actorId),
      ).toEqual({ ok: true })
      expect(await orderKindFields(db, kindId, [ids[1], ids[0]], congregationId, actorId)).toEqual({ ok: true })
      expect((await kindFieldsOf(db, kindId, congregationId)).map(f => [f.name, f.showOnDocuments])).toEqual([
        ['Format', true],
        ['Adresse', false],
      ])
      expect(await deleteKindField(db, kindId, ids[1], congregationId, actorId)).toEqual({ ok: true })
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
      expect(await updateKindField(db, 2_000_000_000, 1, { name: 'X' }, congregationId, actorId)).toBeNull()
      expect(await deleteKindField(db, 2_000_000_000, 1, congregationId, actorId)).toBeNull()
    })
  })

  it('reads another kind’s question as stale, changing nothing', async () => {
    await inCongregation(async ({ db, congregationId, actorId, kindId, otherKindId }) => {
      await createKindField(db, otherKindId, { name: 'Lieu', type: 'text' }, congregationId, actorId)
      const [theirs] = await kindFieldsOf(db, otherKindId, congregationId)
      expect(await updateKindField(db, kindId, theirs.id, { name: 'Pris' }, congregationId, actorId)).toEqual({
        ok: false,
        reason: 'stale',
      })
      expect(await deleteKindField(db, kindId, theirs.id, congregationId, actorId)).toEqual({
        ok: false,
        reason: 'stale',
      })
      expect((await kindFieldsOf(db, otherKindId, congregationId)).map(f => f.name)).toEqual(['Lieu'])
    })
  })

  it('normalises a choice’s options as answers are, without repeats, and refuses one longer than an answer', async () => {
    await inCongregation(async ({ db, congregationId, actorId, kindId }) => {
      const options = ['Sur\u00a0place', 'Sur place ', 'x'.repeat(200)]
      await createKindField(db, kindId, { name: 'Format', type: 'choice', options }, congregationId, actorId)
      const [format] = await kindFieldsOf(db, kindId, congregationId)
      expect(format.options).toEqual(['Sur place', 'x'.repeat(200)])
      const long = { name: 'Long', type: 'choice' as const, options: ['x'.repeat(201)] }
      expect(await createKindField(db, kindId, long, congregationId, actorId)).toEqual({ ok: false, reason: 'option' })
      expect(
        await updateKindField(db, kindId, format.id, { options: ['y'.repeat(201)] }, congregationId, actorId),
      ).toEqual({ ok: false, reason: 'option' })
      expect((await kindFieldsOf(db, kindId, congregationId)).map(f => f.options)).toEqual([format.options])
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

  it('goes with « Dupliquer »: the copy asks the same questions, in their order, with no answers', async () => {
    await inCongregation(async ({ db, congregationId, actorId, kindId, eventId }) => {
      const format = { name: 'Format', type: 'choice' as const, options: ['Hybride'], showOnDocuments: false }
      await createKindField(db, kindId, { name: 'Lieu', type: 'text' }, congregationId, actorId)
      await createKindField(db, kindId, format, congregationId, actorId)
      const [lieu] = await kindFieldsOf(db, kindId, congregationId)
      await setEventFieldValues(db, eventId, [{ fieldId: lieu.id, value: 'Annexe' }], congregationId, actorId)
      const copy = await duplicateTemplate(db, kindId, congregationId, actorId, {
        today: '2026-12-03',
        withRepetitions: false,
      })
      const copied = await kindFieldsOf(db, copy?.id ?? -1, congregationId)
      expect(copied.map(f => [f.name, f.type, f.options, f.showOnDocuments])).toEqual([
        ['Lieu', 'text', [], true],
        ['Format', 'choice', ['Hybride'], false],
      ])
      expect(await db.eventFieldValue.count({ where: { fieldId: { in: copied.map(f => f.id) } } })).toBe(0)
      expect(await kindFieldsOf(db, kindId, congregationId)).toHaveLength(2)
    })
  })
})
