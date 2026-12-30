import { type ComponentProps, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PrintMap } from '~/features/territories/model/print-map'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import * as m from '~/i18n/paraglide/messages'
import { renderPdfBuffer } from '~/shared/infra/pdf.server'
import type { Entrance } from '~/shared/types/entrance'
import { readPdf } from '~/tests/helpers/pdf-text'
import { TerritoryDocument, ZONE_MAP_SIZE } from './TerritoryDocument'

const MAP: PrintMap = {
  ...ZONE_MAP_SIZE,
  shapes: { park: '', water: '', building: '', path: '', rail: '', minorRoad: 'M0 9L250 9', majorRoad: '' },
  labels: [{ name: 'Rue Henri Gorjus', x: 12, y: 100, angle: 85 }],
  zone: 'M20 20L200 20L200 300Z',
  strokeScale: 1,
}

const CENTER = { lat: 45.7, lng: 4.8 }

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
    googleMapId: undefined,
    googleMapKey: undefined,
    ...props,
  })
  return renderPdfBuffer(document as never, options)
}
const render = async (props: Partial<ComponentProps<typeof TerritoryDocument>>) => readPdf(await print(props))

async function firstPageOf(buffer: Awaited<ReturnType<typeof print>>) {
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await getDocument({ data: new Uint8Array(buffer), disableFontFace: true }).promise
  const page = await pdf.getPage(1)
  const { fnArray, argsArray } = await page.getOperatorList()
  return {
    OPS,
    items: (await page.getTextContent()).items,
    steps: fnArray.map((step, i) => ({ step, args: argsArray[i] })),
  }
}

/** On the first page: how many clips each text is under, and the box of each shape, in the order they are drawn. */
async function drawnOn(buffer: Awaited<ReturnType<typeof print>>) {
  const { OPS, steps } = await firstPageOf(buffer)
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

/** On the first page: how opaque its see-through fills are, and the texts that are turned. */
async function lookOf(buffer: Awaited<ReturnType<typeof print>>) {
  const { OPS, items, steps } = await firstPageOf(buffer)
  const states = steps.flatMap(({ step, args }) => (step === OPS.setGState ? (args[0] as [string, number][]) : []))
  return {
    opacities: states.filter(([key]) => key === 'ca').map(([, value]) => value),
    turned: items.flatMap(item => ('str' in item && Math.abs(item.transform[1]) > 1 ? [item.str] : [])),
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('TerritoryDocument, for a territory made by zone', () => {
  it('prints the map alone, under the usual header', async () => {
    const pages = await render({ zone: { map: MAP, withList: false, center: CENTER } })

    expect(pages).toHaveLength(1)
    expect(pages[0].text).toContain('T24')
    expect(pages[0].text).toContain(`12 ${m.territory_doc_unit_homes()}`)
    expect(pages[0].text).toContain('Rue Henri Gorjus')
    expect(pages[0].text).toContain('OpenStreetMap')
    expect(pages[0].text).not.toContain('Rue Voltaire')
  })

  // react-pdf clips its children again once turned: steep names lost their first letters.
  it('draws the streets and the zone, and writes the street names out of their clip', async () => {
    const { clips, boxes } = await drawnOn(await print({ zone: { map: MAP, withList: false, center: CENTER } }))
    const credits = [...clips.keys()].find(text => text.includes('OpenStreetMap')) ?? ''

    expect(clips.get('Rue Henri Gorjus')).toBe(1)
    expect(clips.get(credits)).toBe(1)
    expect(boxes).toContain('0 9 250 9')
    expect(boxes).toContain('20 20 200 300')
  })

  it('shows the streets through the zone, and turns their names with them', async () => {
    const card = await print({ zone: { map: MAP, withList: false, center: CENTER } })
    const { boxes } = await drawnOn(card)
    const { opacities, turned } = await lookOf(card)

    expect(boxes.indexOf('0 9 250 9')).toBeLessThan(boxes.indexOf('20 20 200 300'))
    // Between nothing at all, which strokes report for their missing fill, and hiding the streets.
    expect(opacities.filter(opacity => opacity > 0 && opacity < 0.3)).toHaveLength(1)
    expect(turned).toContain('Rue Henri Gorjus')
  })

  it('says on the map what the card went out for, and that a demo is one', async () => {
    const printed = { zone: { map: MAP, withList: false, center: CENTER }, attributionCampaign: true }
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
        zone: { map: MAP, withList: false, center: CENTER },
      })

      expect(pages).toHaveLength(1)
      expect(pages[0].text).toContain('Marc D.')
    },
  )

  it('ends with the territory of the congregation', async () => {
    const asked = vi.fn(async (_address: unknown) => new Response(new Uint8Array(), { status: 404 }))
    vi.stubGlobal('fetch', asked)
    const google = { googleMapKey: 'key', googleMapId: 'id' }
    const zone = { map: MAP, withList: false, center: { lat: 45.71, lng: 4.81 } }
    const perimeter = [CENTER, { lat: 45.8, lng: 4.8 }, { lat: 45.8, lng: 4.9 }]

    const pages = await render({ ...google, zone, perimeter, entrances: [noted, entrance] })
    expect(pages.map(page => page.text.includes(m.territory_doc_map_position()))).toEqual([false, false, true])
    // The middle of the zone, not its first address.
    expect(decodeURIComponent(String(asked.mock.calls[0]?.[0]))).toContain('45.71,4.81')

    // Like the card of a list of entrances, with the position alone when nothing is drawn.
    expect(await render({ ...google, zone })).toHaveLength(2)
    expect(await render({ zone, perimeter })).toHaveLength(1)
  })

  it('gives the addresses that have a note on a second page, without what is known of them', async () => {
    const pages = await render({
      entrances: [entrance, noted],
      owner: 'Marc D.',
      zone: { map: MAP, withList: false, center: CENTER },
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
    expect(await render({ entrances: [blank], zone: { map: MAP, withList: false, center: CENTER } })).toHaveLength(1)

    const pages = await render({ entrances: [noted], zone: { map: MAP, withList: true, center: CENTER } })
    expect(pages).toHaveLength(2)
    expect(pages[1].text).toContain(m.territory_doc_access_doorbell())
  })

  it('adds the list of addresses on a second page when the congregation wants it', async () => {
    const pages = await render({ zone: { map: MAP, withList: true, center: CENTER } })

    expect(pages).toHaveLength(2)
    expect(pages[1].text).toContain('Rue Voltaire')
  })

  it('adds no blank list to an empty zone', async () => {
    expect(await render({ entrances: [], zone: { map: MAP, withList: true, center: CENTER } })).toHaveLength(1)
  })

  it('prints the list in place of a map it cannot draw', async () => {
    const pages = await render({ zone: { map: null, withList: false, center: CENTER } })

    expect(pages).toHaveLength(1)
    expect(pages[0].text).toContain('Rue Voltaire')
  })

  it('says that the map is missing when there is no address to print in its place', async () => {
    // By its words: the PDF hyphenates sentences.
    const notice = m.territory_zone_no_map_view().split(' ')[1]
    const [empty] = await render({ entrances: [], zone: { map: null, withList: false, center: CENTER } })
    expect(empty.text).toContain(notice)

    const [listed] = await render({ zone: { map: null, withList: false, center: CENTER } })
    expect(listed.text).not.toContain(notice)
    const [byEntrance] = await render({ entrances: [] })
    expect(byEntrance.text).not.toContain(notice)
  })

  it('says nothing of the building survey, which is not for the publisher', async () => {
    const [page] = await render({ zone: { map: MAP, withList: false, center: CENTER } })
    const [empty] = await render({ entrances: [], zone: { map: null, withList: false, center: CENTER } })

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
    for (const zone of [undefined, { map: MAP, withList: false, center: CENTER }]) {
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

  it('ends with a Google map when there is a position or a drawn territory to show', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array(), { status: 404 })),
    )
    const google = { googleMapKey: 'key', googleMapId: 'id' }
    const nowhere = {
      ...entrance,
      buildings: [{ ...entrance.buildings[0], latitude: null, longitude: null }],
    } as Entrance
    const perimeter = [CENTER, { lat: 45.8, lng: 4.8 }, { lat: 45.8, lng: 4.9 }]

    expect(await render(google)).toHaveLength(2)
    expect(await render({ ...google, entrances: [nowhere], perimeter })).toHaveLength(2)
    expect(await render({ ...google, entrances: [nowhere] })).toHaveLength(1)
  })
})
