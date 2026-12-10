import type { ImageRule } from './image-rules'

// A page recognised from its picture (shared/ui/pdf/recognise-pdf-pages.ts), as the readers of received documents
// take it: its words, and the rules drawn on it.

/** A word as the engine gives it: its box in pixels from the image's top-left, and the bottom of its line. */
export interface OcrWord {
  text: string
  /** 0 to 100. */
  confidence: number
  bbox: { x0: number; y0: number; x1: number; y1: number }
  lineBottom: number
}

/** The resolution the pages are drawn at before recognition, as pixels per point. */
export const OCR_SCALE = 300 / 72

/** A page's picture, read: its words, and its horizontal rules, both in pixels of the picture straightened. */
export interface RecognisedPage {
  words: OcrWord[]
  rules: ImageRule[]
  /** Pixels per point the page was drawn at: OCR_SCALE, less for a page too large to draw at it. */
  scale: number
}

/**
 * The shortest line in a scan taken for a table's border, in points as at 300 dpi: the length from which the layout
 * reader takes a single line for a row border (speaker-list-layout.ts). Underlines and dashes are shorter.
 */
export const MIN_RULE_LENGTH = 300
