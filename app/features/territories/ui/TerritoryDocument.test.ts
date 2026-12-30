import { type ComponentProps, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PositionMap } from '~/features/territories/model/position-map'
import type { PrintMap } from '~/features/territories/model/print-map'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import * as m from '~/i18n/paraglide/messages'
import { renderPdfBuffer } from '~/shared/infra/pdf.server'
import type { Entrance } from '~/shared/types/entrance'
import { readPdf } from '~/tests/helpers/pdf-text'
import { POSITION_MAP_SIZE, TerritoryDocument, ZONE_MAP_SIZE } from './TerritoryDocument'

const MAP: PrintMap = {
  ...ZONE_MAP_SIZE,
  shapes: { park: '', water: '', building: '', path: '', rail: '', minorRoad: 'M0 9L250 9', majorRoad: '' },
  labels: [{ name: 'Rue Henri Gorjus', x: 12, y: 100, angle: 85 }],
  zone: 'M20 20L200 20L200 300Z',
  strokeScale: 1,
}

const POSITION: PositionMap = {
  ...POSITION_MAP_SIZE,
  shapes: {
    park: '',
    water: '',
    river: '',
    street: 'M0 50L270 50',
    rail: '',
    boundary: 'M0 90L270 90',
    road: '',
    mainRoad: '',
    motorway: 'M0 9L270 9',
  },
  areas: [
    { color: '#C2175B', path: 'M20 20L200 20L200 300Z' },
    { color: null, path: 'M30 30L200 30L200 300Z' },
  ],
  marker: [100, 200],
  names: [{ name: 'Gerland', x: 60, y: 100, size: 7, rank: 'district' }],
  reach: 'town',
}

// The box of each shape, as the PDF gives them back.
const STREET = '0 50 270 50'
const MOTORWAY = '0 9 270 9'
const ZONE = '20 20 200 300'
const MARKER = '0 0 23 32'

/** By its words, not its sentences: the PDF hyphenates them. */
const SURVEY = /b[âa]timent|prospect/i

const entrance = {
  id: 1,
  homes: 12,
  phones: 0,
  access: null,
  accesses: [],
  isOpenEarly: null,
  isMailboxOpen: null,
  notes: '',
  shopKind: '',
  buildings: [
    {
      id: 1,
      number: '14',
      street: 'Rue Voltaire',
      zip: '69100',
      latitude: 45.7,
      longitude: 4.8,
      prospectionDate: new Date(2026, 1, 1),
    },
  ],
} as unknown as Entrance

const noted = {
  ...entrance,
  id: 2,
  access: TerritoryAccess.Doorbell,
  notes: 'Sonner deux fois',
  buildings: [{ ...entrance.buildings[0], id: 2, number: '16' }],
} as Entrance

const print = (props: Partial<ComponentProps<typeof TerritoryDocument>>, options?: { demo: boolean }) => {
  const document = createElement(TerritoryDocument, {
    name: 'T24',
    kind: { key: TerritoryKindKey.Classical, name: null },
    entrances: [entrance],
    ...props,
  })
  return renderPdfBuffer(document as never, options)
}
const render = async (props: Partial<ComponentProps<typeof TerritoryDocument>>) => readPdf(await print(props))

async function pageOf(buffer: Awaited<ReturnType<typeof print>>, number = 1) {
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await getDocument({ data: new Uint8Array(buffer), disableFontFace: true }).promise
  const page = await pdf.getPage(number)
  const { fnArray, argsArray } = await page.getOperatorList()
  return {
    OPS,
    items: (await page.getTextContent()).items,
    steps: fnArray.map((step, i) => ({ step, args: argsArray[i] })),
  }
}

/** How many clips each text is under, and the box of each shape, in the order they are drawn. */
async function drawnOn(buffer: Awaited<ReturnType<typeof print>>, page?: number) {
  const { OPS, steps } = await pageOf(buffer, page)
  const clips = new Map<string, number>()
  const boxes: string[] = []
  const saved: number[] = []
  let depth = 0
  for (const { step, args } of steps) {
    if (step === OPS.save) saved.push(depth)
    if (step === OPS.restore) depth = saved.pop() ?? 0
    if (step === OPS.clip || step === OPS.eoClip) depth++
    if (step === OPS.constructPath && args[2] != null) boxes.push([...args[2]].join(' '))
    if (step === OPS.showText) {
      clips.set(args[0].map((glyph: { unicode?: string }) => glyph?.unicode ?? '').join(''), depth)
    }
  }
  return { clips, boxes }
}

/** How opaque its see-through fills are, and the texts that are turned. */
async function lookOf(buffer: Awaited<ReturnType<typeof print>>, page?: number) {
  const { OPS, items, steps } = await pageOf(buffer, page)
  const states = steps.flatMap(({ step, args }) => (step === OPS.setGState ? (args[0] as [string, number][]) : []))
  return {
    fills: steps.flatMap(({ step, args }) => (step === OPS.setFillRGBColor ? [String(args[0])] : [])),
    opacities: states.filter(([key]) => key === 'ca').map(([, value]) => value),
    turned: items.flatMap(item => ('str' in item && Math.abs(item.transform[1]) > 1 ? [item.str] : [])),
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('TerritoryDocument, for a territory made by zone', () => {
  it('prints the map alone, under the usual header', async () => {
    const pages = await render({ zone: { map: MAP, withList: false } })

    expect(pages).toHaveLength(1)
    expect(pages[0].text).toContain('T24')
    expect(pages[0].text).toContain(`12 ${m.territory_doc_unit_homes()}`)
    expect(pages[0].text).toContain('Rue Henri Gorjus')
    expect(pages[0].text).toContain('OpenStreetMap')
    expect(pages[0].text).not.toContain('Rue Voltaire')
  })

  // react-pdf clips its children again once turned: steep names lost their first letters.
  it('draws the streets and the zone, and writes the street names out of their clip', async () => {
    const { clips, boxes } = await drawnOn(await print({ zone: { map: MAP, withList: false } }))
    const credits = [...clips.keys()].find(text => text.includes('OpenStreetMap')) ?? ''

    expect(clips.get('Rue Henri Gorjus')).toBe(1)
    expect(clips.get(credits)).toBe(1)
    expect(boxes).toContain('0 9 250 9')
    expect(boxes).toContain('20 20 200 300')
  })

  it('shows the streets through the zone, and turns their names with them', async () => {
    const card = await print({ zone: { map: MAP, withList: false } })
    const { boxes } = await drawnOn(card)
    const { opacities, turned } = await lookOf(card)

    expect(boxes.indexOf('0 9 250 9')).toBeLessThan(boxes.indexOf('20 20 200 300'))
    // Between nothing at all, which strokes report for their missing fill, and hiding the streets.
    expect(opacities.filter(opacity => opacity > 0 && opacity < 0.3)).toHaveLength(1)
    expect(turned).toContain('Rue Henri Gorjus')
  })

  it('says on the map what the card went out for, and that a demo is one', async () => {
    const printed = { zone: { map: MAP, withList: false }, attributionCampaign: true }
    const [page] = await readPdf(await print(printed, { demo: true }))

    expect(page.text).toContain(m.territory_doc_watermark_campaign())
    expect(page.text).toContain(m.demo_banner_label())
  })

  it.each([...Object.values(TerritoryKindKey).map(key => ({ key, name: null })), { key: '6f1d2a34', name: 'Foyers' }])(
    'keeps its holder on the same page, even under a long name ($key)',
    async kind => {
      const pages = await render({
        kind,
        name: 'Centre-ville, gare nord et quartier neuf',
        owner: 'Marc D.',
        zone: { map: MAP, withList: false },
      })

      expect(pages).toHaveLength(1)
      expect(pages[0].text).toContain('Marc D.')
    },
  )

  it('ends with the territory of the congregation', async () => {
    const zone = { map: MAP, withList: false }
    const pages = await render({ zone, position: POSITION, entrances: [noted, entrance] })

    expect(pages.map(page => page.text.includes(m.territory_doc_map_position()))).toEqual([false, false, true])
    expect(await render({ zone })).toHaveLength(1)
  })

  it('gives the addresses that have a note on a second page, without what is known of them', async () => {
    const pages = await render({
      entrances: [entrance, noted],
      owner: 'Marc D.',
      zone: { map: MAP, withList: false },
    })

    expect(pages).toHaveLength(2)
    expect(pages[1].text).toContain('T24')
    expect(pages[1].text).toContain('16 Rue Voltaire')
    expect(pages[1].text).toContain('Sonner deux fois')
    expect(pages[1].text).toContain('Marc D.')
    expect(pages[1].text).not.toContain('14 Rue Voltaire')
    expect(pages[1].text).not.toContain(m.territory_doc_access_doorbell())
    expect(pages[1].text).not.toMatch(SURVEY)
  })

  it('adds no page of notes for a blank one, nor when the list already gives them', async () => {
    const blank = { ...entrance, notes: ' \n ' } as Entrance
    expect(await render({ entrances: [blank], zone: { map: MAP, withList: false } })).toHaveLength(1)

    const pages = await render({ entrances: [noted], zone: { map: MAP, withList: true } })
    expect(pages).toHaveLength(2)
    expect(pages[1].text).toContain(m.territory_doc_access_doorbell())
  })

  it('adds the list of addresses on a second page when the congregation wants it', async () => {
    const pages = await render({ zone: { map: MAP, withList: true } })

    expect(pages).toHaveLength(2)
    expect(pages[1].text).toContain('Rue Voltaire')
  })

  it('adds no blank list to an empty zone', async () => {
    expect(await render({ entrances: [], zone: { map: MAP, withList: true } })).toHaveLength(1)
  })

  it('prints the list in place of a map it cannot draw', async () => {
    const pages = await render({ zone: { map: null, withList: false } })

    expect(pages).toHaveLength(1)
    expect(pages[0].text).toContain('Rue Voltaire')
  })

  it('says that the map is missing when there is no address to print in its place', async () => {
    // By its words: the PDF hyphenates sentences.
    const notice = m.territory_zone_no_map_view().split(' ')[1]
    const [empty] = await render({ entrances: [], zone: { map: null, withList: false } })
    expect(empty.text).toContain(notice)

    const [listed] = await render({ zone: { map: null, withList: false } })
    expect(listed.text).not.toContain(notice)
    const [byEntrance] = await render({ entrances: [] })
    expect(byEntrance.text).not.toContain(notice)
  })

  it('says nothing of the building survey, which is not for the publisher', async () => {
    const [page] = await render({ zone: { map: MAP, withList: false } })
    const [empty] = await render({ entrances: [], zone: { map: null, withList: false } })

    for (const { text } of [page, empty]) expect(text).not.toMatch(SURVEY)
  })
})

describe('TerritoryDocument, for a territory made of entrances', () => {
  it('prints its list', async () => {
    const pages = await render({})

    expect(pages).toHaveLength(1)
    expect(pages[0].text).toContain('Rue Voltaire')
    expect(pages[0].text).toContain(`12 ${m.territory_doc_unit_homes()}`)
  })

  const many = (notes: string, count = 24) =>
    Array.from({ length: count }, (_, i) => ({
      ...noted,
      id: i,
      notes: `${notes} fin${i}.`,
      buildings: [{ ...entrance.buildings[0], id: i, number: `n${i}.` }],
    })) as Entrance[]

  it('says who has it at the bottom of every page of the list', async () => {
    const pages = await render({ entrances: many('Sonner'), owner: 'Marc D.' })

    expect(pages.length).toBeGreaterThan(2)
    for (const page of pages) expect(page.text).toContain('Marc D.')
  })

  it.each([1, 2, 3])('never parts an address from its note at the end of a page (%i lines before)', async lines => {
    const [first, ...others] = many('Le gardien ouvre le matin, passer le voir avant dix heures.')
    const pages = await render({ entrances: [{ ...first, notes: Array(lines).fill('x').join('\n') }, ...others] })

    expect(pages.length).toBeGreaterThan(2)
    for (const { text } of pages) {
      const addresses = [...text.matchAll(/n(\d+)\. Rue/g)].map(([, id]) => id).filter(id => id !== '0')
      const notes = [...text.matchAll(/fin(\d+)\./g)].map(([, id]) => id)
      expect(addresses).toEqual(notes)
    }
  })

  // One name per line: few characters, but taller than a page.
  it.each([
    ['one long paragraph', 'Un long mot. '.repeat(200)],
    ['many short lines', 'ab\n'.repeat(30)],
  ])('prints in full, clear of the holder, a note longer than a page: %s', async (_, note) => {
    for (const zone of [undefined, { map: MAP, withList: false }]) {
      const pages = await render({ entrances: many(note, 1), owner: 'Marc D.', ...(zone && { zone }) })

      expect(pages.map(page => page.text).join(' ')).toContain('fin0.')
      for (const page of pages) {
        const holder = page.items.find(item => item.str.includes('Marc D.'))?.y ?? Number.NaN
        const above = page.items.filter(item => item.y > holder + 1)
        expect(Math.min(...page.items.map(item => item.y))).toBeCloseTo(holder)
        expect(Math.min(...above.map(item => item.y))).toBeGreaterThan(holder + 10)
      }
    }
  })

  it('ends with a map of the congregation, credited, when it could be drawn', async () => {
    const pages = await render({ position: POSITION })
    expect(pages).toHaveLength(2)
    expect(pages[1].text).toContain('Gerland')
    expect(pages[1].text).toContain('OpenStreetMap')
    expect(pages[1].text).toContain(m.territory_doc_map_position())
    expect(await render({ position: null })).toHaveLength(1)
  })

  it('draws the roads, then the zones one can see them through, then the marker, explained under the map', async () => {
    const card = await print({ position: POSITION })
    const { boxes } = await drawnOn(card, 2)
    const { fills, opacities } = await lookOf(card, 2)
    const order = [STREET, MOTORWAY, ZONE, MARKER].map(box => boxes.indexOf(box))

    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(boxes.filter(box => box === MARKER)).toHaveLength(2)
    expect(fills).toContain('#c2175b')
    const [zone, boundary] = opacities.filter(opacity => opacity > 0 && opacity < 0.5)
    expect(zone).toBeGreaterThan(boundary)
    expect(boundary).toBeGreaterThan(0)
  })

  it('explains no marker when there is none', async () => {
    const card = await print({ position: { ...POSITION, marker: null } })

    expect((await drawnOn(card, 2)).boxes).not.toContain(MARKER)
    expect((await readPdf(card))[1].text).not.toContain(m.territory_doc_map_position())
  })

  it('borders the streets of a district only: a town has too many', async () => {
    const streets = async (reach: PositionMap['reach']) => {
      const { boxes } = await drawnOn(await print({ position: { ...POSITION, reach } }), 2)
      return boxes.filter(box => box === STREET).length
    }
    expect(await streets('town')).toBe(1)
    expect(await streets('district')).toBe(2)
  })

  it('says on the last page too that a demo is one, without a page more', async () => {
    const pages = await readPdf(await print({ position: POSITION }, { demo: true }))
    const [, last] = await render({ position: POSITION })

    expect(pages).toHaveLength(2)
    expect(pages[1].text.length).toBeGreaterThan(last.text.length)
  })
})
