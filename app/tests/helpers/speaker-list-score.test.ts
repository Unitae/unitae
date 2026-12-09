import { describe, expect, it } from 'vitest'
import type { ParsedSpeakerList } from '~/features/events/model/speaker-list-parse'
import { type ExpectedRead, scoreSpeakerListRead } from './speaker-list-score'

const expected: ExpectedRead = {
  speakers: [
    { name: 'Paul LEROY', phones: ['06 12 34 56 78', '01 43 62 18 40'], emails: ['paul@exemple.fr'], talks: [12, 54] },
    { name: 'Hugo BLANC', phones: ['06 98 11 23 40'], emails: [], talks: [3] },
    { name: 'Jean MARTIN', phones: [], emails: ['jean@exemple.fr'], talks: [] },
  ],
  contacts: { responsible: { name: 'Marc DUPONT', phones: ['06 55 66 77 88', '04 74 00 00 00'], emails: [] } },
}

function speaker(name: string, fields: Partial<ParsedSpeakerList['speakers'][number]> = {}) {
  return { name, phone: '', phone2: '', email: '', email2: '', talks: [], ...fields }
}

describe('scoreSpeakerListRead', () => {
  it('counts a speaker right when every field is, phones and e-mails in any order and spelling', () => {
    const score = scoreSpeakerListRead(
      {
        contacts: {},
        speakers: [
          speaker('paul leroy', {
            phone: '01.43.62.18.40',
            phone2: '+33 6 12 34 56 78',
            email: 'Paul@exemple.fr',
            talks: [54, 12],
          }),
          speaker('Hugo BLANC', { phone: '06 98 11 23 40', talks: [3, 45] }),
          speaker('Liste du', { talks: [11] }),
        ],
      },
      expected,
    )

    expect(score).toMatchObject({ speakers: 3, right: 1, partial: 1, missed: 1, fake: 1 })
  })

  it('counts a contact right with one of the phones the list gives for them, and a slot filled for nobody as fake', () => {
    const score = scoreSpeakerListRead(
      {
        contacts: { responsibleName: 'Marc Dupont', responsiblePhone: '04 74 00 00 00', coordinatorName: 'Objet' },
        speakers: [],
      },
      expected,
    )

    expect(score).toMatchObject({ contacts: 1, contactsRight: 1, contactsFake: 1 })
  })

  it('counts a contact wrong when the read gives an e-mail the list does not', () => {
    const score = scoreSpeakerListRead(
      { contacts: { responsibleName: 'Marc DUPONT', responsibleEmail: 'other@exemple.fr' }, speakers: [] },
      expected,
    )

    expect(score.contactsRight).toBe(0)
  })
})
