import { strongEtag } from '~/shared/infra/conditional-response.server'
import { zonedNow } from '~/shared/utils/zoned-now'

/**
 * The sheet's renderer, as a number: bumped by hand whenever the layout or the rendering changes. The app has no build
 * identifier to derive it from, so a change to the renderer that is not matched by a bump would keep the old tags.
 */
export const DYNAMIC_PDF_RENDERER_VERSION = 1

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
export function dynamicPdfEtag(inputs: DynamicPdfInputs): string {
  return strongEtag({ renderer: DYNAMIC_PDF_RENDERER_VERSION, ...inputs })
}

/** The calendar day of an instant in the congregation's timezone, as YYYY-M-D. */
export function calendarDayOf(instant: Date, timezone: string): string {
  const local = zonedNow(timezone, instant)
  return `${local.getFullYear()}-${local.getMonth() + 1}-${local.getDate()}`
}
