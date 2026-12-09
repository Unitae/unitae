import { describe, expect, it } from 'vitest'
import { parseSpeakerList } from './speaker-list-parse'

describe('parseSpeakerList', () => {
  it('reads a table: name, phones, e-mails and talk numbers per row, headers and titles skipped', () => {
    const parsed = parseSpeakerList([
      'ASSEMBLÉE DE BAGNOLET',
      'Liste des orateurs — novembre 2026',
      'Nom Téléphone E-mail Discours',
      'Paul LEROY 06 12 34 56 78 paul.leroy@exemple.fr 12, 54, 102, 131, 180, 194',
      'Hugo BLANC 06.98.11.23.40 3 - 45',
      'Olivier LAMBERT o.lambert@exemple.fr 27 84 158',
    ])
    expect(parsed.speakers).toEqual([
      {
        name: 'Paul LEROY',
        phone: '06 12 34 56 78',
        phone2: '',
        email: 'paul.leroy@exemple.fr',
        email2: '',
        talks: [12, 54, 102, 131, 180, 194],
      },
      { name: 'Hugo BLANC', phone: '06.98.11.23.40', phone2: '', email: '', email2: '', talks: [3, 45] },
      {
        name: 'Olivier LAMBERT',
        phone: '',
        phone2: '',
        email: 'o.lambert@exemple.fr',
        email2: '',
        talks: [27, 84, 158],
      },
    ])
  })

  it('folds a wrapped cell — a second phone or e-mail, more talks — into the row above', () => {
    const parsed = parseSpeakerList([
      'Samuel NKOMO 07 62 40 18 99 samuel.nkomo@exemple.fr 19, 61, 88,',
      '01 48 57 22 10 discours.bagnolet@exemple.fr 150, 172, 189',
    ])
    expect(parsed.speakers).toEqual([
      {
        name: 'Samuel NKOMO',
        phone: '07 62 40 18 99',
        phone2: '01 48 57 22 10',
        email: 'samuel.nkomo@exemple.fr',
        email2: 'discours.bagnolet@exemple.fr',
        talks: [19, 61, 88, 150, 172, 189],
      },
    ])
  })

  it('reads a list where a name stands alone and its details follow', () => {
    const parsed = parseSpeakerList(['Frère Arnaud PICARD', 'Tél. : +33 6 27 73 50 14 — n° 25, 64, 110'])
    expect(parsed.speakers).toEqual([
      { name: 'Arnaud PICARD', phone: '+33 6 27 73 50 14', phone2: '', email: '', email2: '', talks: [25, 64, 110] },
    ])
  })

  it('reads the coordinator and the public talk coordinator at the head of the list', () => {
    const parsed = parseSpeakerList([
      'Coordinateur : Alain BRUNET · 06 75 20 48 13 · alain.brunet@exemple.fr',
      'Responsable des discours publics : Paul LEROY · 06 12 34 56 78 · discours.bagnolet@exemple.fr',
      'Paul LEROY 06 12 34 56 78 12, 54',
    ])
    expect(parsed.contacts).toEqual({
      coordinatorName: 'Alain BRUNET',
      coordinatorPhone: '06 75 20 48 13',
      coordinatorEmail: 'alain.brunet@exemple.fr',
      responsibleName: 'Paul LEROY',
      responsiblePhone: '06 12 34 56 78',
      responsibleEmail: 'discours.bagnolet@exemple.fr',
    })
    expect(parsed.speakers.map(s => s.name)).toEqual(['Paul LEROY'])
  })

  it('keeps no more than two phones and two e-mails, as the lists carry', () => {
    const parsed = parseSpeakerList([
      'Kevin ROCHE 07 12 90 44 61 01 48 45 20 77 06 00 00 00 01 a@exemple.fr b@exemple.fr c@exemple.fr',
    ])
    expect(parsed.speakers[0]).toMatchObject({
      phone: '07 12 90 44 61',
      phone2: '01 48 45 20 77',
      email: 'a@exemple.fr',
      email2: 'b@exemple.fr',
    })
  })

  it('reads nothing from a scanned page', () => {
    expect(parseSpeakerList([])).toEqual({ contacts: {}, speakers: [] })
  })
})

describe('parseSpeakerList, what is not a speaker', () => {
  const names = (lines: string[]) => parseSpeakerList(lines).speakers.map(speaker => speaker.name)

  it('gives the talks after « Discours n° » to the speaker above, not to a row of their own', () => {
    const parsed = parseSpeakerList([
      'BERTIN Frédéric',
      ' : 09 11 22 33 09    : 06 11 22 33 10',
      ' : f.bertin@exemple.fr',
      'Discours n° 7 - 8 - 18 - 45 – 46',
    ])
    expect(parsed.speakers).toEqual([
      {
        name: 'BERTIN Frédéric',
        phone: '09 11 22 33 09',
        phone2: '06 11 22 33 10',
        email: 'f.bertin@exemple.fr',
        email2: '',
        talks: [7, 8, 18, 45, 46],
      },
    ])
  })

  it('takes no talk from a date, a street number, a scripture reference or a reference code', () => {
    const parsed = parseSpeakerList([
      'Liste du 11 novembre 2026 · 3 frères',
      'Nous vous transmettons la liste des orateurs (sfg 4:10).',
      'Paul LEROY 06 12 34 56 78 12, 54',
      '14, rue des Lilas',
      'ASSEMBLÉE DE VERNAY · AB-07',
    ])
    expect(parsed.speakers.map(({ name, talks }) => ({ name, talks }))).toEqual([
      { name: 'Paul LEROY', talks: [12, 54] },
    ])
  })

  it('reads no speaker from a letterhead, a hall address or the place and date of the letter', () => {
    expect(
      names([
        'ASSEMBLÉE LOCALE DE VERNAY',
        'Salle du Royaume : 21 Av. des Pins 69000',
        'Salle du Royaume des Témoins de Jéhovah · 12-14 Avenue des Pins · Mail : congregation@exemple.fr',
        'À Vernay, le 10 novembre 2026',
        'Hugo BLANC',
        '06 98 11 23 40',
        'h.blanc@exemple.fr',
        '3 - 45',
      ]),
    ).toEqual(['Hugo BLANC'])
  })

  it('keeps the name when a label spelled letter by letter stands beside it', () => {
    const parsed = parseSpeakerList([
      'Kevin MARTIN',
      'D I S C O U R S',
      '06 11 22 33 01',
      '32 - 50 - 67',
      'k.martin@exemple.fr',
    ])
    expect(parsed.speakers).toEqual([
      {
        name: 'Kevin MARTIN',
        phone: '06 11 22 33 01',
        phone2: '',
        email: 'k.martin@exemple.fr',
        email2: '',
        talks: [32, 50, 67],
      },
    ])
  })

  it('gives the details on a note line to the speaker it is written under', () => {
    const parsed = parseSpeakerList([
      'Élie MARTIN   06 12 34 56 78   elie.martin@exemple.fr   4, 26, 141',
      'Pas disponible en décembre   01 43 62 18 40',
    ])
    expect(names(['Élie MARTIN   06 12 34 56 78   4', 'Pas disponible en décembre   01 43 62 18 40'])).toEqual([
      'Élie MARTIN',
    ])
    expect(parsed.speakers[0]).toMatchObject({ phone: '06 12 34 56 78', phone2: '01 43 62 18 40' })
  })

  it('joins an e-mail address cut after its « @ » with the domain on the next line', () => {
    const parsed = parseSpeakerList(['Grégoire FONTAINE   —   gregoire.fontaine@   —', 'exemple-long.fr'])
    expect(parsed.speakers).toEqual([
      {
        name: 'Grégoire FONTAINE',
        phone: '',
        phone2: '',
        email: 'gregoire.fontaine@exemple-long.fr',
        email2: '',
        talks: [],
      },
    ])
  })

  it('takes no talk from a page number', () => {
    expect(parseSpeakerList(['Paul LEROY 06 12 34 56 78 12', '1 / 2']).speakers[0]?.talks).toEqual([12])
  })
})

describe('parseSpeakerList, the contacts at the head or the foot of a list', () => {
  it('reads two contacts side by side under their roles, without colons, and no speaker from them', () => {
    const parsed = parseSpeakerList([
      'Coordinateur   Coordinateur au programme des discours',
      'Alain BRUNET   Paul LEROY',
      '06 75 20 48 13   06 12 34 56 78 / 04 74 00 00 00',
      'alain.brunet@exemple.fr   discours@exemple.fr',
      'Mise à jour le 12 octobre 2026',
      'Orateurs   Numéros de discours',
      'Paul LEROY   12, 54',
      '06 12 34 56 78',
    ])
    expect(parsed.contacts).toEqual({
      coordinatorName: 'Alain BRUNET',
      coordinatorPhone: '06 75 20 48 13',
      coordinatorEmail: 'alain.brunet@exemple.fr',
      responsibleName: 'Paul LEROY',
      responsiblePhone: '06 12 34 56 78',
      responsibleEmail: 'discours@exemple.fr',
    })
    expect(parsed.speakers.map(speaker => speaker.name)).toEqual(['Paul LEROY'])
  })

  it('reads the contacts signed at the foot, their names above their roles', () => {
    const parsed = parseSpeakerList([
      'Amitiés fraternelles,',
      'Olivier MARTIN   Hugo BLANC',
      'Coordinateur du programme des discours publics   Coordinateur du collège des anciens',
      '06 11 22 33 02   06 11 22 33 03',
      'o.martin@exemple.fr   h.blanc@exemple.fr',
    ])
    expect(parsed.contacts).toEqual({
      responsibleName: 'Olivier MARTIN',
      responsiblePhone: '06 11 22 33 02',
      responsibleEmail: 'o.martin@exemple.fr',
      coordinatorName: 'Hugo BLANC',
      coordinatorPhone: '06 11 22 33 03',
      coordinatorEmail: 'h.blanc@exemple.fr',
    })
    expect(parsed.speakers).toEqual([])
  })

  it('reads a contact whose labelled details follow the role, the name written above it', () => {
    const parsed = parseSpeakerList([
      'René DURAND',
      'Coordinateur du programme des discours publics — Assemblée de Vernay',
      'Portable : 06 11 22 33 04',
      'Téléphone : 04 11 22 33 05',
      'E-mail : r.durand@exemple.fr',
      'Merci beaucoup pour votre collaboration.',
    ])
    expect(parsed.contacts).toEqual({
      responsibleName: 'René DURAND',
      responsiblePhone: '06 11 22 33 04',
      responsibleEmail: 'r.durand@exemple.fr',
    })
    expect(parsed.speakers).toEqual([])
  })

  it('reads the contact in the letterhead’s second column, and not the congregation’s own phone', () => {
    const parsed = parseSpeakerList([
      'ASSEMBLÉE DE VERNAY   Coordinateur du programme des discours publics',
      '14, rue des Lilas   Christophe LAMBERT',
      'Lieu dit « Les Pins »    : 04 11 22 33 06  : 06 11 22 33 07',
      '69000 VERNAY    : c.lambert@exemple.fr',
      ' : 04 11 22 33 08',
      ' : congregation@exemple.fr',
      'Vernay, le 28 septembre 2026',
      'Chers Frères,',
      'BERTIN Frédéric',
      ' : 09 11 22 33 09',
      ' : f.bertin@exemple.fr',
      'Discours n° 7 - 8',
    ])
    expect(parsed.contacts).toEqual({
      responsibleName: 'Christophe LAMBERT',
      responsiblePhone: '04 11 22 33 06',
      responsibleEmail: 'c.lambert@exemple.fr',
    })
    expect(parsed.speakers.map(({ name, phone, talks }) => ({ name, phone, talks }))).toEqual([
      { name: 'BERTIN Frédéric', phone: '09 11 22 33 09', talks: [7, 8] },
    ])
  })

  it('reads « Coordinateur des discours publics » as the public talk coordinator, in French or English', () => {
    expect(parseSpeakerList(['Coordinateur des discours publics : Marc DUPONT · 06 55 66 77 88']).contacts).toEqual({
      responsibleName: 'Marc DUPONT',
      responsiblePhone: '06 55 66 77 88',
      responsibleEmail: '',
    })
    const english = parseSpeakerList(['COORDINATOR   PUBLIC TALK COORDINATOR', 'Pascal DURAND   Marc DUPONT'])
    expect(english.contacts).toMatchObject({ coordinatorName: 'Pascal DURAND', responsibleName: 'Marc DUPONT' })
  })
})

describe('parseSpeakerList, contacts and numbers written otherwise', () => {
  it('reads « Coordinateur discours public », without a preposition, as the public talk coordinator', () => {
    const parsed = parseSpeakerList([
      'Coordinateur discours public',
      'Rémi DUVAL  •  06 11 22 33 01',
      'd.duval@exemple.fr',
      'Coordinateur collège d’anciens',
      'Henri VALADE  •  07.11.22.33.02',
      'h.valade@exemple.fr',
    ])
    expect(parsed.contacts).toEqual({
      responsibleName: 'Rémi DUVAL',
      responsiblePhone: '06 11 22 33 01',
      responsibleEmail: 'd.duval@exemple.fr',
      coordinatorName: 'Henri VALADE',
      coordinatorPhone: '07.11.22.33.02',
      coordinatorEmail: 'h.valade@exemple.fr',
    })
  })

  it('takes no talk from a phone missing a digit, written as dotted pairs', () => {
    expect(parseSpeakerList(['Henri VALADE   7.11.22.33.02', 'h.valade@exemple.fr']).speakers).toEqual([
      { name: 'Henri VALADE', phone: '', phone2: '', email: 'h.valade@exemple.fr', email2: '', talks: [] },
    ])
  })

  it('gives no contact whose name cannot be read: a lone e-mail must not change someone else’s record', () => {
    expect(
      parseSpeakerList(['Coordinateur discours public', 'd.duval@exemple.fr', 'Orateurs et discours']).contacts,
    ).toEqual({})
  })
})
