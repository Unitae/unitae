import { describe, expect, it } from 'vitest'
import { layoutLines, type PdfPageLayout, type PdfShape, type PdfTextBox } from '~/shared/utils/pdf-layout'
import { arrangeSpeakerListLines } from './speaker-list-layout'
import { readSpeakerList } from './speaker-list-parse'

function box(text: string, x: number, y: number, width = text.length * 4.5): PdfTextBox {
  return { text, x, y, width, height: 10, font: 'f1' }
}

/** A table border as Word draws it: one segment per cell, at the same height. */
function border(y: number): PdfShape[] {
  return [40, 160, 290, 410].map(x => ({ x, y, width: 118, height: 0.5 }))
}

function page(boxes: PdfTextBox[], shapes: PdfShape[] = []): PdfPageLayout[] {
  return [{ width: 595, height: 842, boxes, shapes }]
}

function card(name: string, talks: string, phone: string, email: string, x: number, top: number): PdfTextBox[] {
  return [
    box(name, x, top),
    box(`Discours : ${talks}`, x, top - 14),
    box(`Téléphone : ${phone}`, x, top - 28),
    box(`E-mail : ${email}`, x, top - 42),
  ]
}

describe('arrangeSpeakerListLines', () => {
  it('reads cards in two columns one column after the other, even offset in height', () => {
    const pages = page([
      box('Nous vous transmettons la liste des orateurs recommandés pour présenter des discours.', 40, 700, 500),
      ...card('Pierre DUVAL', '12', '06 11 22 33 44', 'p.duval@exemple.fr', 40, 650),
      ...card('Luc BERNARD', '7, 9', '06 11 22 33 55', 'l.bernard@exemple.fr', 40, 580),
      ...card('Marc PETIT', '3', '06 11 22 33 66', 'm.petit@exemple.fr', 300, 650),
      ...card('Henri VALADE', '41', '06 11 22 33 77', 'h.valade@exemple.fr', 300, 573),
      box('Merci beaucoup pour votre collaboration, et à bientôt pour les prochains échanges.', 40, 480, 500),
    ])

    const lines = arrangeSpeakerListLines(pages)

    expect(lines.slice(1, 3)).toEqual(['Pierre DUVAL', 'Discours : 12'])
    expect(lines.indexOf('Marc PETIT')).toBeGreaterThan(lines.indexOf('E-mail : l.bernard@exemple.fr'))
    expect(readSpeakerList(pages).speakers.map(({ name, phone, talks }) => ({ name, phone, talks }))).toEqual([
      { name: 'Pierre DUVAL', phone: '06 11 22 33 44', talks: [12] },
      { name: 'Luc BERNARD', phone: '06 11 22 33 55', talks: [7, 9] },
      { name: 'Marc PETIT', phone: '06 11 22 33 66', talks: [3] },
      { name: 'Henri VALADE', phone: '06 11 22 33 77', talks: [41] },
    ])
  })

  it('reads a bordered table row as one line, the name first, though its cells are centred in height', () => {
    const pages = page(
      [
        box('Orateurs', 60, 510),
        box('N° discours', 180, 510),
        box('Téléphone', 310, 510),
        box('Mail', 450, 510),
        box('p.duval@exemple.fr', 420, 484),
        box('1, 2, 3,', 170, 478),
        box('pierre.duval@exemple.org', 415, 472),
        box('Pierre DUVAL', 50, 466),
        box('06 11 22 33 44', 300, 466),
        box('34, 53', 175, 454),
        box('l.bernard@exemple.fr', 420, 434),
        box('9, 25', 170, 428),
        box('Luc BERNARD', 50, 420),
        box('06 11 22 33 55', 300, 420),
      ],
      [...border(500), ...border(450), ...border(405)],
    )

    expect(arrangeSpeakerListLines(pages)[1]?.startsWith('Pierre DUVAL')).toBe(true)
    expect(readSpeakerList(pages).speakers).toEqual([
      {
        name: 'Pierre DUVAL',
        phone: '06 11 22 33 44',
        phone2: '',
        email: 'p.duval@exemple.fr',
        email2: 'pierre.duval@exemple.org',
        talks: [1, 2, 3, 34, 53],
      },
      {
        name: 'Luc BERNARD',
        phone: '06 11 22 33 55',
        phone2: '',
        email: 'l.bernard@exemple.fr',
        email2: '',
        talks: [9, 25],
      },
    ])
  })

  it('leaves a table whose columns are not whole speakers line by line', () => {
    const pages = page([
      box('Pierre DUVAL', 40, 600),
      box('06 11 22 33 44', 200, 600),
      box('12, 54', 400, 600),
      box('Luc BERNARD', 40, 580),
      box('06 11 22 33 55', 200, 580),
      box('7, 9', 400, 580),
      box('Marc PETIT', 40, 560),
      box('06 11 22 33 66', 200, 560),
      box('3', 400, 560),
    ])

    expect(arrangeSpeakerListLines(pages)).toEqual(layoutLines(pages))
  })

  it('merges no bordered band that holds a role heading: the contacts stay as they are read today', () => {
    const pages = page(
      [
        box('COORDINATEUR', 40, 700),
        box('RESPONSABLE DES DISCOURS', 300, 700),
        box('Pascal DURAND', 40, 686),
        box('Marc DUPONT', 300, 686),
        box('06 11 22 33 44', 40, 672),
        box('06 11 22 33 55', 300, 672),
      ],
      [
        { x: 40, y: 720, width: 515, height: 0.5 },
        { x: 40, y: 660, width: 515, height: 0.5 },
      ],
    )

    expect(readSpeakerList(pages).contacts).toMatchObject({
      coordinatorName: 'Pascal DURAND',
      coordinatorPhone: '06 11 22 33 44',
      responsibleName: 'Marc DUPONT',
      responsiblePhone: '06 11 22 33 55',
    })
  })
})
