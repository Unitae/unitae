import { afterAll, describe, expect, it } from 'vitest'
import { createKindField } from '~/features/events/index.server'
import { disconnect, type Fixture, inCongregation } from '../../../server/kind-fields.test-fixture'

// « Modifier la réunion » and « Créer un nouvel évènement » save the kind's questions from the form (D15, D60). Against the
// database, rolled back.

const { saveEventFieldAnswers } = await import('./_event-field-answers.server')

afterAll(disconnect)

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}

async function question(
  { db, congregationId, actorId }: Fixture,
  kindId: number,
  name: string,
  type: 'text' | 'link' | 'person' | 'choice',
) {
  const options = type === 'choice' ? ['Hybride'] : []
  await createKindField(db, kindId, { name, type, options }, congregationId, actorId)
  const field = await db.eventKindField.findFirstOrThrow({ where: { eventKindId: kindId, name } })
  return field.id
}

const answers = ({ db, eventId }: Fixture) =>
  db.eventFieldValue.findMany({ where: { eventId }, orderBy: { fieldId: 'asc' }, select: { value: true } })
const zeroWidth = '\u200b\u200b'

describe('saveEventFieldAnswers', () => {
  it('names the refused question and why, saving nothing of the form', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId, kindId } = fixture
      const lieu = await question(fixture, kindId, 'Lieu', 'text')
      const lien = await question(fixture, kindId, 'Lien', 'link')
      const sent = form({ [`field-${lieu}`]: 'Annexe', [`field-${lien}`]: 'ftp://x' })
      expect(await saveEventFieldAnswers(db, eventId, sent, congregationId, actorId)).toEqual({
        fieldId: lien,
        reason: 'link',
      })
      expect(await answers(fixture)).toEqual([])
    })
  })

  it('reads only the event’s own kind’s questions, and returns null for a form without answers', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId, kindId, otherKindId } = fixture
      const lieu = await question(fixture, kindId, 'Lieu', 'text')
      const theirs = await question(fixture, otherKindId, 'Autre', 'text')
      const sent = form({ [`field-${lieu}`]: 'Annexe', [`field-${theirs}`]: 'ignorée' })
      expect(await saveEventFieldAnswers(db, eventId, sent, congregationId, actorId)).toBeNull()
      expect(await answers(fixture)).toEqual([{ value: 'Annexe' }])
      expect(await saveEventFieldAnswers(db, eventId, form({ name: 'Réunion' }), congregationId, actorId)).toBeNull()
    })
  })

  it('clears an answer the editor blanks: a text, a person left on no one, a choice left on « Aucun »', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId, kindId, memberId } = fixture
      const lieu = await question(fixture, kindId, 'Lieu', 'text')
      const contact = await question(fixture, kindId, 'Contact', 'person')
      const format = await question(fixture, kindId, 'Format', 'choice')
      const given = {
        [`field-${lieu}`]: 'Annexe',
        [`field-${contact}`]: String(memberId),
        [`field-${format}`]: 'Hybride',
      }
      await saveEventFieldAnswers(db, eventId, form(given), congregationId, actorId)
      expect(await answers(fixture)).toHaveLength(3)
      const blanked = { [`field-${lieu}`]: '  ', [`field-${contact}`]: '', [`field-${format}`]: '__none__' }
      expect(await saveEventFieldAnswers(db, eventId, form(blanked), congregationId, actorId)).toBeNull()
      expect(await answers(fixture)).toEqual([])
    })
  })

  it('leaves the answers already given when a new meeting’s form sends blanks, and saves the others', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId, eventId, kindId } = fixture
      const lieu = await question(fixture, kindId, 'Lieu', 'text')
      const salle = await question(fixture, kindId, 'Salle', 'text')
      const lien = await question(fixture, kindId, 'Lien', 'link')
      await saveEventFieldAnswers(db, eventId, form({ [`field-${lieu}`]: 'Annexe' }), congregationId, actorId)
      const blank = form({ [`field-${lieu}`]: zeroWidth, [`field-${salle}`]: 'B' })
      expect(await saveEventFieldAnswers(db, eventId, blank, congregationId, actorId, { keepGiven: true })).toBeNull()
      expect(await answers(fixture)).toEqual([{ value: 'Annexe' }, { value: 'B' }])
      const bad = form({ [`field-${lieu}`]: '', [`field-${lien}`]: 'ftp://x' })
      expect(await saveEventFieldAnswers(db, eventId, bad, congregationId, actorId, { keepGiven: true })).toEqual({
        fieldId: lien,
        reason: 'link',
      })
    })
  })
})
