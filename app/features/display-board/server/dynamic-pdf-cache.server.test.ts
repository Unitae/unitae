import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultAppearance } from '~/features/display-board/model/board-appearance'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { BoardSheetData } from '~/features/display-board/ui/dynamic/pdf/board-sheet'
import {
  clearDynamicPdfCache,
  type DynamicPdfRender,
  dynamicPdfCacheKey,
  renderDynamicPdf,
} from './dynamic-pdf-cache.server'

const _CHANGED_DATA: BoardSheetData = {
  type: DynamicType.EventsList,
  plan: { groups: [], text: [{ id: 1, kind: 'paragraph', text: 'Nouveau' }] },
}

const BASE: DynamicPdfRender = {
  congregationId: 10,
  locale: 'fr',
  demo: false,
  filename: 'évènements.pdf',
  sheet: {
    title: 'Évènements',
    congregationName: 'Assemblée de Lyon',
    // 01:00 UTC on the 15th is 14:00 on the 15th in Nouméa.
    asOf: new Date('2026-10-15T01:00:00Z'),
    timezone: 'Pacific/Noumea',
  },
  data: { type: DynamicType.EventsList, plan: { groups: [], text: [] } },
  appearance: defaultAppearance(DynamicType.EventsList),
}

/** One field changed at a time: each must miss the cache. */
const CHANGES: [string, DynamicPdfRender][] = [
  [
    'the data',
    {
      ...BASE,
      data: {
        type: DynamicType.EventsList,
        plan: { groups: [], text: [{ id: 1, kind: 'paragraph', text: 'Nouveau' }] },
      },
    },
  ],
  ['the appearance', { ...BASE, appearance: { ...BASE.appearance, accent: 'plum' as const } }],
  ['the title', { ...BASE, filename: 'autre.pdf', sheet: { ...BASE.sheet, title: 'Autre' } }],
  ['the language', { ...BASE, locale: 'en' }],
  ['the timezone', { ...BASE, sheet: { ...BASE.sheet, timezone: 'Europe/Paris' } }],
  ['the congregation', { ...BASE, congregationId: 11 }],
  ['the demo mark', { ...BASE, demo: true }],
  ['the printed day', { ...BASE, sheet: { ...BASE.sheet, asOf: new Date('2026-10-16T01:00:00Z') } }],
]

/** A render that answers the given text as a PDF. */
function pdf(text: string, status = 200): () => Promise<Response> {
  return () => Promise.resolve(new Response(text, { status, headers: { 'Content-Type': 'application/pdf' } }))
}

/** A render that must not be called: a cache hit never reaches it. */
const mustNotRender = () => Promise.reject(new Error('rendered again'))

async function bodyOf(response: Response): Promise<string> {
  return new TextDecoder().decode(await response.arrayBuffer())
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production')
  clearDynamicPdfCache()
})

afterEach(() => {
  vi.unstubAllEnvs()
  clearDynamicPdfCache()
})

describe('renderDynamicPdf in production', () => {
  it('answers the same sheet again from the cache, without rendering it, as private and not stored', async () => {
    await renderDynamicPdf(BASE, pdf('first'))

    const again = await renderDynamicPdf(BASE, mustNotRender)

    expect(again.status).toBe(200)
    expect(await bodyOf(again)).toBe('first')
    expect(again.headers.get('Cache-Control')).toBe('private, no-store')
    expect(again.headers.get('Content-Type')).toBe('application/pdf')
    expect(again.headers.get('ETag')).toBeNull()
  })

  it.each(CHANGES)('renders again when %s changes', async (_label, changed) => {
    await renderDynamicPdf(BASE, pdf('first'))

    const response = await renderDynamicPdf(changed, pdf('changed'))

    expect(await bodyOf(response)).toBe('changed')
  })

  it('hits across a UTC day boundary inside one day of the congregation', async () => {
    // Nouméa is UTC+11: 23:30 UTC on the 15th and 00:30 UTC on the 16th are 10:30 and 11:30 on the 16th there.
    await renderDynamicPdf(
      { ...BASE, sheet: { ...BASE.sheet, asOf: new Date('2026-10-15T23:30:00Z') } },
      pdf('morning'),
    )

    const later = await renderDynamicPdf(
      { ...BASE, sheet: { ...BASE.sheet, asOf: new Date('2026-10-16T00:30:00Z') } },
      mustNotRender,
    )

    expect(await bodyOf(later)).toBe('morning')
  })

  it('does not keep an unsuccessful render', async () => {
    await renderDynamicPdf(BASE, pdf('PDF generation failed', 500))

    const response = await renderDynamicPdf(BASE, pdf('fixed'))

    expect(await bodyOf(response)).toBe('fixed')
  })

  it('renders without the cache when the key cannot be built, and keeps nothing of it', async () => {
    const unreadable: DynamicPdfRender = { ...BASE, sheet: { ...BASE.sheet, asOf: new Date('not a date') } }

    const first = await renderDynamicPdf(unreadable, pdf('uncached'))
    const second = await renderDynamicPdf(unreadable, pdf('uncached again'))

    expect(await bodyOf(first)).toBe('uncached')
    expect(await bodyOf(second)).toBe('uncached again')
  })
})

describe('renderDynamicPdf outside production', () => {
  it('renders every time, so a layout change in development shows at once', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    await renderDynamicPdf(BASE, pdf('first'))

    const response = await renderDynamicPdf(BASE, pdf('second'))

    expect(await bodyOf(response)).toBe('second')
  })
})

describe('dynamicPdfCacheKey', () => {
  it('is the same for equal renders, whatever the order of their keys', () => {
    const reordered: DynamicPdfRender = {
      appearance: BASE.appearance,
      data: BASE.data,
      sheet: BASE.sheet,
      filename: BASE.filename,
      demo: BASE.demo,
      locale: BASE.locale,
      congregationId: BASE.congregationId,
    }

    expect(dynamicPdfCacheKey(reordered)).toBe(dynamicPdfCacheKey(BASE))
  })

  it('throws on data it cannot write canonically', () => {
    const withMap = { ...BASE, data: { type: DynamicType.EventsList, plan: new Map() } } as unknown as DynamicPdfRender

    expect(() => dynamicPdfCacheKey(withMap)).toThrow('canonical JSON')
  })
})
