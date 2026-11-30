import { afterAll, describe, expect, it } from 'vitest'
import { disconnect, type Fixture, inCongregation } from './kind-fields.test-fixture'

// An event's answers to its kind's questions (spec D15, D60). Against the database, in a congregation of its own,
// rolled back.

const { createKindField, deleteKindField } = await import('./kind-fields.server')
const { setEventFieldValues } = await import('./event-field-values.server')
const { kindFieldsOf, eventFieldValuesOf } = await import('./kind-fields.queries')

afterAll(disconnect)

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
