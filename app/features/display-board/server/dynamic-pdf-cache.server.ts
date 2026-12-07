import { createHash } from 'node:crypto'
import type { BoardAppearance } from '~/features/display-board/model/board-appearance'
import type { BoardSheetData, BoardSheetOptions } from '~/features/display-board/ui/dynamic/pdf/board-sheet'
import logger from '~/shared/infra/logger.server'
import { LruCache } from '~/shared/infra/lru-cache.server'
import { canonicalJson } from '~/shared/utils/canonical-json'
import { zonedNow } from '~/shared/utils/zoned-now'

/** The rendered sheets this process keeps, by count and by bytes. A process starts empty, so a deploy starts empty. */
export const DYNAMIC_PDF_CACHE_LIMITS = { maxEntries: 50, maxBytes: 50 * 1024 * 1024 } as const

const NO_STORE = 'private, no-store'
const KEPT_HEADERS = ['Content-Type', 'Content-Disposition'] as const

/** Everything one render of a dynamic document's sheet is made of, after the reader's rights were applied. */
export interface DynamicPdfRender {
  congregationId: number
  /** The language the sheet is written in. */
  locale: string
  demo: boolean
  filename: string
  sheet: BoardSheetOptions
  data: BoardSheetData
  /** After any preview override: the look the sheet is laid out with. */
  appearance: BoardAppearance
}

/**
 * Each option of the sheet, keyed. Typed over every key of BoardSheetOptions: an option added there fails to compile
 * until it is keyed here.
 */
const SHEET_KEY: { [K in keyof BoardSheetOptions]-?: (sheet: BoardSheetOptions) => unknown } = {
  title: sheet => sheet.title,
  congregationName: sheet => sheet.congregationName,
  timezone: sheet => sheet.timezone,
  // The sheet prints its day and the programme's window turns on it: the congregation's calendar day, not the instant.
  asOf: sheet => calendarDayOf(sheet.asOf, sheet.timezone),
}

/** The calendar day of an instant in a timezone, as YYYY-M-D. */
function calendarDayOf(instant: Date, timezone: string): string {
  const local = zonedNow(timezone, instant)
  return `${local.getFullYear()}-${local.getMonth() + 1}-${local.getDate()}`
}

/**
 * The key of a render: a digest of everything the PDF is made of. It names no reader. The data is already what the
 * reader's rights let them read, so the content decides the bytes, and readers who passed the gate for the same content
 * share one entry: the cache is per process, never sent to a browser, and only served after the rights are checked.
 * Throws when something in the render cannot be written canonically (see canonicalJson), and when the sheet's dates
 * are not valid.
 */
export function dynamicPdfCacheKey(render: DynamicPdfRender): string {
  const sheet = Object.fromEntries(Object.entries(SHEET_KEY).map(([name, keyOf]) => [name, keyOf(render.sheet)]))
  const content = canonicalJson({
    congregationId: render.congregationId,
    locale: render.locale,
    demo: render.demo,
    filename: render.filename,
    sheet,
    data: render.data,
    appearance: render.appearance,
  })
  return createHash('sha256').update(content).digest('hex')
}

interface CachedSheet {
  body: Uint8Array<ArrayBuffer>
  headers: Record<string, string>
}

const cache = new LruCache<CachedSheet>(DYNAMIC_PDF_CACHE_LIMITS)

/** Served from the cache only in production, so a layout change in development shows at once. */
export function dynamicPdfCacheEnabled(): boolean {
  return process.env.NODE_ENV === 'production'
}

/** Empties the cache. For tests. */
export function clearDynamicPdfCache(): void {
  cache.clear()
}

/**
 * Answers a sheet from this process's cache when the same content was rendered before, and renders (then keeps) it
 * otherwise. The reads and the rights checks happen before this: a cached sheet is never served to someone they refused.
 * A failed key renders without the cache; an unsuccessful render is not kept. Always answered `private, no-store`.
 */
export async function renderDynamicPdf(request: DynamicPdfRender, render: () => Promise<Response>): Promise<Response> {
  if (!dynamicPdfCacheEnabled()) return render()

  let key: string
  try {
    key = dynamicPdfCacheKey(request)
  } catch (error) {
    logger.error('Board PDF cache key failed: rendering without the cache', { error })
    return render()
  }

  const kept = cache.get(key)
  if (kept != null) return sheetResponse(kept.body, kept.headers)

  const response = await render()
  if (response.status !== 200) return response
  const body = new Uint8Array(await response.arrayBuffer())
  const headers = keptHeaders(response.headers)
  cache.set(key, { body, headers }, body.byteLength)
  return sheetResponse(body, headers)
}

function keptHeaders(source: Headers): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const name of KEPT_HEADERS) {
    const value = source.get(name)
    if (value != null) headers[name] = value
  }
  return headers
}

function sheetResponse(body: Uint8Array<ArrayBuffer>, headers: Record<string, string>): Response {
  return new Response(body, { status: 200, headers: { ...headers, 'Cache-Control': NO_STORE } })
}
