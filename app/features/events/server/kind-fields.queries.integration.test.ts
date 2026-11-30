import { afterAll, describe, expect, it } from 'vitest'
import { disconnect, inCongregation } from './kind-fields.test-fixture'

// What a kind's questions and an event's answers read back: in the kind's order, the congregation's only. Against the
// database, rolled back.

const { kindFieldsOf, eventFieldValuesOf, eventFieldForm, eventFactsOf } = await import('./kind-fields.queries')

afterAll(disconnect)

describe('kindFieldsOf and eventFieldValuesOf', () => {
  it('read the questions and the answers in the kind’s order, whatever order they were written in', async () => {
    await inCongregation(async ({ db, congregationId, kindId, eventId }) => {
      const field = (name: string, order: number) =>
        db.eventKindField.create({ data: { eventKindId: kindId, name, type: 'text', order, congregationId } })
      const second = await field('Lien', 1)
      const first = await field('Lieu', 0)
      for (const each of [second, first]) {
        await db.eventFieldValue.create({ data: { eventId, fieldId: each.id, value: each.name, congregationId } })
      }
      expect((await kindFieldsOf(db, kindId, congregationId)).map(f => f.name)).toEqual(['Lieu', 'Lien'])
      expect((await eventFieldValuesOf(db, eventId, congregationId)).map(v => v.value)).toEqual(['Lieu', 'Lien'])
      expect(await kindFieldsOf(db, kindId, congregationId + 1)).toEqual([])
    })
  })
})

describe('eventFieldForm', () => {
  it('gives the event’s questions and answers, and the congregation’s people only when a question asks for a person', async () => {
    await inCongregation(async ({ db, congregationId, kindId, eventId, memberId }) => {
      await db.eventKindField.create({ data: { eventKindId: kindId, name: 'Lieu', type: 'text', congregationId } })
      const noPerson = await eventFieldForm(db, { id: eventId, templateId: kindId }, congregationId)
      expect(noPerson.fields.map(f => f.name)).toEqual(['Lieu'])
      expect(noPerson.people).toEqual([])
      await db.eventKindField.create({
        data: { eventKindId: kindId, name: 'Contact', type: 'person', order: 1, congregationId },
      })
      const left = await db.member.create({
        data: { firstname: 'Parti', lastname: 'AILLEURS', leftAt: new Date('2026-01-01'), congregationId },
      })
      const form = await eventFieldForm(db, { id: eventId, templateId: kindId }, congregationId)
      expect(form.people.map(person => person.id)).toEqual([memberId])
      expect(form.people.map(person => person.id)).not.toContain(left.id)
      // A member who has left since stays the answer, choosable in the question naming them only.
      const contact = form.fields.find(field => field.name === 'Contact')
      await db.eventFieldValue.create({
        data: { eventId, fieldId: contact?.id ?? 0, memberId: left.id, congregationId },
      })
      const kept = await eventFieldForm(db, { id: eventId, templateId: kindId }, congregationId)
      expect(kept.people.map(person => person.id)).toEqual([memberId])
      expect(kept.named.map(person => person.id)).toEqual([left.id])
    })
  })

  it('leaves out the answers to another kind’s questions, kept from before « Changer le type »', async () => {
    await inCongregation(async ({ db, congregationId, kindId, otherKindId, eventId }) => {
      const before = await db.eventKindField.create({
        data: { eventKindId: otherKindId, name: 'Ancien', type: 'text', congregationId },
      })
      await db.eventFieldValue.create({ data: { eventId, fieldId: before.id, value: 'Gardé', congregationId } })
      const form = await eventFieldForm(db, { id: eventId, templateId: kindId }, congregationId)
      expect(form.answers).toEqual([])
      expect(await eventFactsOf(db, eventId, congregationId)).toEqual([])
      expect(await db.eventFieldValue.count({ where: { eventId } })).toBe(1)
    })
  })

  it('asks nothing of an event with no kind', async () => {
    await inCongregation(async ({ db, congregationId, eventId }) => {
      expect(await eventFieldForm(db, { id: eventId, templateId: null }, congregationId)).toEqual({
        fields: [],
        answers: [],
        people: [],
        named: [],
      })
    })
  })
})

describe('eventFactsOf', () => {
  it('gives the answered questions in order, a person by their name', async () => {
    await inCongregation(async ({ db, congregationId, kindId, eventId, memberId }) => {
      const contact = await db.eventKindField.create({
        data: { eventKindId: kindId, name: 'Contact', type: 'person', order: 1, congregationId },
      })
      const lieu = await db.eventKindField.create({
        data: { eventKindId: kindId, name: 'Lieu', type: 'text', order: 0, congregationId },
      })
      await db.eventKindField.create({
        data: { eventKindId: kindId, name: 'Vide', type: 'text', order: 2, congregationId },
      })
      await db.eventFieldValue.create({ data: { eventId, fieldId: contact.id, memberId, congregationId } })
      await db.eventFieldValue.create({ data: { eventId, fieldId: lieu.id, value: 'Annexe', congregationId } })
      expect(await eventFactsOf(db, eventId, congregationId)).toEqual([
        { name: 'Lieu', type: 'text', value: 'Annexe' },
        { name: 'Contact', type: 'person', value: 'Alain DUBOIS' },
      ])
    })
  })
})
