import { afterAll, describe, expect, it } from 'vitest'
import { disconnect, type Fixture, inCongregation } from './kind-fields.test-fixture'

// An event's answers to its kind's questions (spec D15, D60). Against the database, in a congregation of its own,
// rolled back.

const { createKindField, deleteKindField, updateKindField } = await import('./kind-fields.server')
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
      expect((await eventFieldValuesOf(db, eventId, congregationId)).map(v => v.fieldId)).toEqual([
        q.Note,
        q.Format,
        q.Lien,
        q['Jusqu’au'],
        q.Contact,
      ])
      expect(
        await setEventFieldValues(db, eventId, [{ fieldId: q.Contact, memberId: null }], congregationId, actorId),
      ).toEqual({ ok: true })
      expect((await eventFieldValuesOf(db, eventId, congregationId)).map(v => v.fieldId)).not.toContain(q.Contact)
      expect(
        await db.auditLog.count({ where: { congregationId, action: 'event.field_values.changed', entityId: eventId } }),
      ).toBe(3)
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

  // A calendar keeps an entry whose last change did not move (D81, the feed shows the answers documents show): a saved
  // or cleared answer moves its event's, an answer saved as it was does not.
  it('moves its event’s last change when an answer is saved or cleared, never when nothing changes', async () => {
    let changes = { saved: 0, same: 0, cleared: 0, old: 0 }
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId } = fixture
      const q = await questions(fixture)
      const old = new Date('2026-01-01T00:00:00Z')
      const lastChange = async () =>
        (await db.event.findFirstOrThrow({ where: { id: eventId }, select: { updatedAt: true } })).updatedAt.getTime()
      const reset = () => db.event.update({ where: { id: eventId }, data: { updatedAt: old } })
      const save = (value: string) =>
        setEventFieldValues(db, eventId, [{ fieldId: q.Lieu, value }], congregationId, actorId)
      await reset()
      await save('Annexe')
      const saved = await lastChange()
      await reset()
      await save('Annexe')
      const same = await lastChange()
      await reset()
      await save('')
      changes = { saved, same, cleared: await lastChange(), old: old.getTime() }
    })
    expect(changes.saved).toBeGreaterThan(changes.old)
    expect(changes.same).toBe(changes.old)
    expect(changes.cleared).toBeGreaterThan(changes.old)
  })

  it('refuses an answer its question cannot take, saving none of the batch', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId, otherKindId } = fixture
      const q = await questions(fixture)
      const other = await db.eventKindField.create({
        data: { eventKindId: otherKindId, name: 'Autre', type: 'text', congregationId },
      })
      for (const bad of [
        { fieldId: q.Format, value: 'Visio', reason: 'choice' },
        { fieldId: q.Lien, value: 'javascript:alert(1)', reason: 'link' },
        { fieldId: q['Jusqu’au'], value: '2027-02-30', reason: 'date' },
        // No member of the congregation (RLS hides another's, which reads the same).
        { fieldId: q.Contact, memberId: 2_000_000_000, reason: 'person' },
        { fieldId: q.Contact, memberId: Number.NaN, reason: 'person' },
        { fieldId: q.Lieu, value: 'x'.repeat(501), reason: 'long' },
        { fieldId: other.id, value: 'x', reason: 'field' },
      ]) {
        expect(
          await setEventFieldValues(
            db,
            eventId,
            [{ fieldId: q.Note, value: 'gardée ?' }, bad],
            congregationId,
            actorId,
          ),
        ).toEqual({ ok: false, reason: bad.reason, fieldId: bad.fieldId })
      }
      expect(await eventFieldValuesOf(db, eventId, congregationId)).toEqual([])
    })
  })

  it('refuses a member who has left, but keeps one an answer already names', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId } = fixture
      const q = await questions(fixture)
      const left = await db.member.create({
        data: { firstname: 'Parti', lastname: 'AILLEURS', leftAt: new Date('2026-01-01'), congregationId },
      })
      expect(
        await setEventFieldValues(db, eventId, [{ fieldId: q.Contact, memberId: left.id }], congregationId, actorId),
      ).toEqual({ ok: false, reason: 'person', fieldId: q.Contact })
      await db.eventFieldValue.create({ data: { eventId, fieldId: q.Contact, memberId: left.id, congregationId } })
      expect(
        await setEventFieldValues(db, eventId, [{ fieldId: q.Contact, memberId: left.id }], congregationId, actorId),
      ).toEqual({ ok: true })
    })
  })

  it('refuses a person of another congregation', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId } = fixture
      const q = await questions(fixture)
      const stamp = `fields-other-${process.pid}-${String(Date.now())}`
      const otherId = (await db.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(otherId)}'`)
      const stranger = await db.member.create({
        data: { firstname: 'Paul', lastname: 'MARTIN', congregationId: otherId },
      })
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      expect(
        await setEventFieldValues(
          db,
          eventId,
          [{ fieldId: q.Contact, memberId: stranger.id }],
          congregationId,
          actorId,
        ),
      ).toEqual({ ok: false, reason: 'person', fieldId: q.Contact })
    })
  })

  it('keeps an unchanged answer its question would now refuse, and takes an option with a no-break space', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId, kindId } = fixture
      const q = await questions(fixture)
      await setEventFieldValues(db, eventId, [{ fieldId: q.Format, value: 'Hybride' }], congregationId, actorId)
      await updateKindField(db, kindId, q.Format, { options: ['Sur\u00a0place', 'Visio'] }, congregationId, actorId)
      expect(
        await setEventFieldValues(
          db,
          eventId,
          [
            { fieldId: q.Format, value: 'Hybride' },
            { fieldId: q.Lieu, value: 'Annexe' },
          ],
          congregationId,
          actorId,
        ),
      ).toEqual({ ok: true })
      expect(
        await setEventFieldValues(db, eventId, [{ fieldId: q.Format, value: 'Sur place' }], congregationId, actorId),
      ).toEqual({ ok: true })
      expect((await eventFieldValuesOf(db, eventId, congregationId)).map(v => v.value)).toContain('Sur place')
      expect(
        await setEventFieldValues(db, eventId, [{ fieldId: q.Format, value: 'Hybride' }], congregationId, actorId),
      ).toEqual({ ok: false, reason: 'choice', fieldId: q.Format })
    })
  })

  it('loses a question’s answers with the question, and finds nothing for an event of another congregation', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId } = fixture
      const q = await questions(fixture)
      await setEventFieldValues(db, eventId, [{ fieldId: q.Lieu, value: 'Annexe' }], congregationId, actorId)
      await deleteKindField(db, fixture.kindId, q.Lieu, congregationId, actorId)
      expect(await eventFieldValuesOf(db, eventId, congregationId)).toEqual([])
      expect(await setEventFieldValues(db, 2_000_000_000, [], congregationId, actorId)).toBeNull()
    })
  })
})
