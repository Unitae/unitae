import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { strongEtag } from '~/shared/infra/conditional-response.server'
import logger from '~/shared/infra/logger.server'
import { zonedNow } from '~/shared/utils/zoned-now'

const FALLBACK_BUILD_ID = 'no-build-id'

/**
 * Identifies the code that lays the sheet out and renders it: the first 16 hex of the SHA-256 of the file this code runs
 * from, read once when the module loads. In production that file is the whole server bundle, so any server change
 * (the PDF layout included) gives a new id with the deploy; in development and tests it is this module's source.
 * Deterministic for a release, so every pod of it agrees. If the file cannot be read, a fixed id is used and a warning
 * is logged once: the tags then survive a deploy, which is the reason to keep the read.
 */
function buildIdFromCode(): string {
  try {
    return createHash('sha256')
      .update(readFileSync(fileURLToPath(import.meta.url)))
      .digest('hex')
      .slice(0, 16)
  } catch (error) {
    logger.warn('Board PDF build id unavailable: tags will not change with the code', { error })
    return FALLBACK_BUILD_ID
  }
}

export const DYNAMIC_PDF_BUILD_ID = buildIdFromCode()

/** Everything a dynamic document's PDF is made of, after the reader's rights were applied. */
export interface DynamicPdfInputs {
  congregationId: number
  /** The reader: the sheet is what their section visibility lets them read, so two readers never share a tag. */
  readerId: number
  /** The language the sheet is written in. */
  locale: string
  /** Whether the sheet carries the demo mark. */
  demo: boolean
  title: string
  congregationName: string
  timezone: string
  /** The congregation's calendar day when the sheet is printed: it is printed, and the programme's window turns on it. */
  day: string
  /** The appearance the sheet is laid out with, after any preview override. */
  appearance: unknown
  /** The sheet's data, as the renderer receives it. */
  data: unknown
}

/** The ETag of a dynamic document's PDF: the same tag means the same bytes. */
export function dynamicPdfEtag(inputs: DynamicPdfInputs, build: string = DYNAMIC_PDF_BUILD_ID): string {
  return strongEtag({ build, ...inputs })
}

/** The calendar day of an instant in the congregation's timezone, as YYYY-M-D. */
export function calendarDayOf(instant: Date, timezone: string): string {
  const local = zonedNow(timezone, instant)
  return `${local.getFullYear()}-${local.getMonth() + 1}-${local.getDate()}`
}
