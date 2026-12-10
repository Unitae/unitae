// A word recognised in the picture of a page (shared/ui/pdf/recognise-pdf-pages.ts), as the readers of received
// documents take it.

/** A word as the engine gives it: its box in pixels from the image's top-left, and the bottom of its line. */
export interface OcrWord {
  text: string
  /** 0 to 100. */
  confidence: number
  bbox: { x0: number; y0: number; x1: number; y1: number }
  lineBottom: number
}

/** The resolution the pages are drawn at before recognition. */
export const OCR_DPI = 300
