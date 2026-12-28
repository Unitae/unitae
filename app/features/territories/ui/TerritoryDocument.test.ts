import { type ComponentProps, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PrintMap } from '~/features/territories/model/print-map'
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
  buildings: [{ id: 1, number: '14', street: 'Rue Voltaire', zip: '69100', latitude: 45.7, longitude: 4.8 }],
} as unknown as Entrance

const print = (props: Partial<ComponentProps<typeof TerritoryDocument>>) => {
  const document = createElement(TerritoryDocument, {
    name: 'T24',
    type: TerritoryKindKey.Classical,
    entrances: [entrance],
    googleMapId: undefined,
    googleMapKey: undefined,
    ...props,
  })
  return renderPdfBuffer(document as never)
}
const render = async (props: Partial<ComponentProps<typeof TerritoryDocument>>) => readPdf(await print(props))

/** On the first page: how many clips each text is under, and the box of each shape. */
async function drawnOn(buffer: Awaited<ReturnType<typeof print>>) {
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await getDocument({ data: new Uint8Array(buffer), disableFontFace: true }).promise
  const { fnArray, argsArray } = await (await pdf.getPage(1)).getOperatorList()
  const clips = new Map<string, number>()
  const boxes: string[] = []
  const saved: number[] = []
  let depth = 0
  for (const [i, operation] of fnArray.entries()) {
    if (operation === OPS.save) saved.push(depth)
    if (operation === OPS.restore) depth = saved.pop() ?? 0
    if (operation === OPS.clip || operation === OPS.eoClip) depth++
    if (operation === OPS.constructPath && argsArray[i][2] != null) boxes.push([...argsArray[i][2]].join(' '))
    if (operation === OPS.showText) {
      clips.set(argsArray[i][0].map((glyph: { unicode?: string }) => glyph?.unicode ?? '').join(''), depth)
    }
  }
  return { clips, boxes }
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

  it.each(Object.values(TerritoryKindKey))(
    'keeps its holder on the same page, even under a long name (%s)',
    async type => {
      const pages = await render({
        type,
        name: 'Centre-ville, gare nord et quartier neuf',
        owner: 'Marc D.',
        zone: { map: MAP, withList: false },
      })

      expect(pages).toHaveLength(1)
      expect(pages[0].text).toContain('Marc D.')
    },
  )

  it('leaves out the Google page, which would only show the position again', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array(), { status: 404 })),
    )
    expect(await render({ googleMapKey: 'key', googleMapId: 'id', zone: { map: MAP, withList: false } })).toHaveLength(
      1,
    )
    expect(await render({ googleMapKey: 'key', googleMapId: 'id', zone: { map: null, withList: false } })).toHaveLength(
      2,
    )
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

  it('says nothing of the building survey, which is not for the publisher', async () => {
    const [page] = await render({ zone: { map: MAP, withList: false } })
    const [empty] = await render({ entrances: [], zone: { map: null, withList: false } })

    expect(page.text).not.toContain(m.prospection_count({ count: 1 }))
    expect(empty.text).not.toContain(m.territory_zone_inside_empty())
  })
})

describe('TerritoryDocument, for a territory made of entrances', () => {
  it('prints its list', async () => {
    const pages = await render({})

    expect(pages).toHaveLength(1)
    expect(pages[0].text).toContain('Rue Voltaire')
    expect(pages[0].text).toContain(`12 ${m.territory_doc_unit_homes()}`)
  })
})
