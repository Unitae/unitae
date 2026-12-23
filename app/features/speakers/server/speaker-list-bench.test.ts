import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { OurBrother, OurSpeakerListPage } from '~/features/speakers/model/our-speaker.type'
import { ocrPageLayout, pagesToRecognise } from '~/features/speakers/model/speaker-list-ocr'
import { readSpeakerList } from '~/features/speakers/model/speaker-list-parse'
import { OCR_SCALE, type OcrWord } from '~/shared/utils/ocr-word'
import { hasDrawnText, type PdfPageLayout } from '~/shared/utils/pdf-layout'
import { readPdfLayoutOf } from '~/tests/helpers/pdf-text'
import { type ExpectedRead, type ReadScore, scoreSpeakerListRead } from '~/tests/helpers/speaker-list-score'
import { renderOurSpeakerListPdf } from './our-speaker-list-pdf.server'

// The test bench of the list import: real lists' layouts, anonymised (scripts/anonymise-speaker-list.ts), each with
// what the list really says, plus our own list read back. The scores are pinned: a change to the reader that moves
// one shows here, and the pinned numbers are updated with it, so every change states what it gains or loses.

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'speaker-lists')
/** Our own list drawn at 300 dpi and recognised by the engine the browser runs (tesseract.js, French), once. */
const OCR_OURS = join(import.meta.dirname, '__fixtures__', 'speaker-lists-ocr', 'ours.json')

const SHAPES: Record<string, string> = {
  A: 'a letter, one shaded card per speaker with its talks beside, the two contacts signed at the foot',
  B: 'a two-column table (speaker, talks), the two contacts side by side at the head without colons',
  C: 'stacked blocks: name, phone, e-mail, then the talks on their own line',
  D: 'labelled cards in two columns, offset in height, the coordinator after the list',
  E: 'a letter with one block per speaker, talks after « Discours n° », the coordinator in the letterhead',
  F: 'a bordered table whose cells are centred in height, the two contacts side by side at the head',
  G: 'one line per speaker in borderless columns, the two contacts named with colons',
  H: 'a bordered table, part of the text drawn as outlines by the printer driver, so no reader sees it',
}

/** What each shape reads as today. Update with the reader, in the same change. */
const BASELINE: Record<string, ReadScore> = {
  A: { speakers: 2, right: 2, partial: 0, missed: 0, fake: 0, contacts: 2, contactsRight: 2, contactsFake: 0 },
  B: { speakers: 2, right: 2, partial: 0, missed: 0, fake: 0, contacts: 2, contactsRight: 2, contactsFake: 0 },
  C: { speakers: 4, right: 4, partial: 0, missed: 0, fake: 0, contacts: 0, contactsRight: 0, contactsFake: 0 },
  D: { speakers: 5, right: 5, partial: 0, missed: 0, fake: 0, contacts: 1, contactsRight: 1, contactsFake: 0 },
  E: { speakers: 9, right: 9, partial: 0, missed: 0, fake: 0, contacts: 1, contactsRight: 1, contactsFake: 0 },
  F: { speakers: 8, right: 8, partial: 0, missed: 0, fake: 0, contacts: 2, contactsRight: 2, contactsFake: 0 },
  G: { speakers: 5, right: 5, partial: 0, missed: 0, fake: 0, contacts: 2, contactsRight: 2, contactsFake: 0 },
  H: { speakers: 5, right: 3, partial: 1, missed: 1, fake: 1, contacts: 2, contactsRight: 0, contactsFake: 0 },
  oursRecognised: {
    speakers: 3,
    right: 3,
    partial: 0,
    missed: 0,
    fake: 0,
    contacts: 2,
    contactsRight: 2,
    contactsFake: 0,
  },
  ours: { speakers: 3, right: 3, partial: 0, missed: 0, fake: 0, contacts: 2, contactsRight: 2, contactsFake: 0 },
}

interface Fixture {
  shape: string
  pages: PdfPageLayout[]
  expected: ExpectedRead
}

const fixtures: Fixture[] = readdirSync(FIXTURES)
  .filter(file => file.endsWith('.json'))
  .sort()
  .map(file => JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as Fixture)

function brother(memberId: number, name: string, extra: Partial<OurBrother> = {}): OurBrother {
  return {
    memberId,
    name,
    appointment: null,
    onList: true,
    talks: [],
    note: '',
    record: { phone: '', email: '' },
    phoneMode: 'record',
    phoneCustom: '',
    phone2: '',
    emailMode: 'record',
    emailCustom: '',
    email2: '',
    shared: { phones: [], emails: [] },
    ...extra,
  }
}

const OUR_LIST: OurSpeakerListPage = {
  candidatesRole: { key: 'orateurs', name: 'Orateurs publics' },
  responsibleRole: { key: 'coord-discours', name: 'Coordinateur du programme des discours publics' },
  header: {
    coordinator: { name: 'Pascal DURAND', phone: '06 11 22 33 44', email: 'p.durand@exemple.fr' },
    responsible: { name: 'Marc DUPONT', phone: '06 55 66 77 88', email: 'discours.lilas@exemple.fr' },
  },
  brothers: [
    brother(2, 'Élie MARTIN', {
      talks: [4, 26, 141],
      note: 'Pas disponible en décembre',
      shared: { phones: ['06 12 34 56 78', '01 43 62 18 40'], emails: ['elie.martin@exemple.fr'] },
    }),
    brother(3, 'Paul LEROY', { onList: false, shared: { phones: ['06 99 99 99 99'], emails: [] } }),
    brother(4, 'Jean ROUSSEAU', { talks: [12] }),
    brother(5, 'Grégoire FONTAINE', {
      shared: { phones: [], emails: ['gregoire.fontaine-lambert.discours@exemple-tres-long.fr'] },
    }),
  ],
  recipients: [],
  changedAt: null,
  digest: 'sha',
}

const OUR_LIST_READ: ExpectedRead = {
  speakers: [
    {
      name: 'Élie MARTIN',
      phones: ['06 12 34 56 78', '01 43 62 18 40'],
      emails: ['elie.martin@exemple.fr'],
      talks: [4, 26, 141],
    },
    { name: 'Jean ROUSSEAU', phones: [], emails: [], talks: [12] },
    {
      name: 'Grégoire FONTAINE',
      phones: [],
      emails: ['gregoire.fontaine-lambert.discours@exemple-tres-long.fr'],
      talks: [],
    },
  ],
  contacts: {
    coordinator: { name: 'Pascal DURAND', phones: ['06 11 22 33 44'], emails: ['p.durand@exemple.fr'] },
    responsible: { name: 'Marc DUPONT', phones: ['06 55 66 77 88'], emails: ['discours.lilas@exemple.fr'] },
  },
}

describe('reading received speakers lists', () => {
  it('has a fixture for every shape described, and a description for every fixture', () => {
    expect(fixtures.map(fixture => fixture.shape)).toEqual(Object.keys(SHAPES))
  })

  for (const fixture of fixtures) {
    it(`shape ${fixture.shape}, ${SHAPES[fixture.shape]}`, () => {
      expect(scoreSpeakerListRead(readSpeakerList(fixture.pages), fixture.expected)).toEqual(BASELINE[fixture.shape])
    })
  }

  it('notices text drawn as outlines in shape H, and in no other', () => {
    expect(fixtures.filter(fixture => hasDrawnText(fixture.pages)).map(fixture => fixture.shape)).toEqual(['H'])
  })

  it('asks for the picture of no list written as text, only of the drawn one', () => {
    expect(
      fixtures.filter(fixture => pagesToRecognise(fixture.pages).length > 0).map(fixture => fixture.shape),
    ).toEqual(['H'])
  })

  async function ourListPages() {
    const { content } = await renderOurSpeakerListPdf(OUR_LIST, {
      congregationName: 'Saint-Étienne Nord',
      timezone: 'Europe/Paris',
      locale: 'fr',
      now: new Date('2026-11-11T09:00:00Z'),
    })
    return readPdfLayoutOf(content)
  }

  it('our own list, as the other congregations receive it', async () => {
    const pages = await ourListPages()

    expect(pagesToRecognise(pages)).toEqual([])
    expect(scoreSpeakerListRead(readSpeakerList(pages), OUR_LIST_READ)).toEqual(BASELINE.ours)
  })

  it('our own list read from its picture, as a scan of it would be', async () => {
    const { words } = JSON.parse(readFileSync(OCR_OURS, 'utf8')) as { words: OcrWord[] }
    // A scan has neither text nor drawn rules: only the recognised words.
    const scan = (await ourListPages()).map(page =>
      ocrPageLayout({ ...page, shapes: [] }, { words, rules: [], scale: OCR_SCALE }),
    )

    expect(scoreSpeakerListRead(readSpeakerList(scan), OUR_LIST_READ)).toEqual(BASELINE.oursRecognised)
  })
})
