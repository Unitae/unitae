import { OCR_DPI, type OcrWord } from '~/shared/utils/ocr-word'
import { hasDrawnText, type PdfPageLayout, type PdfTextBox } from '~/shared/utils/pdf-layout'
import type { ParsedSpeakerList } from './speaker-list-parse'

// A received list read from the picture of its pages, for the pages a PDF does not give as text: a scan, or a page
// partly drawn as outlines. The words the engine recognises become text boxes like the ones pdf.js gives, so the
// same layout reader and parser read them; nothing here touches a list written as text. Pure: the recognition itself
// runs in the browser (shared/ui/pdf/recognise-pdf-pages.ts).

/** Below this, the engine doubts the word: a lone letter is then a bullet or a speck, an e-mail worth checking. */
const DOUBTFUL = 60
/** A bullet (•) comes out as a lone « e » or « o », neither of them a French word, whatever the engine's confidence. */
const BULLET = /^[eo•·●◦▪■]$/
/** How far below its own box a word's line may end and still be its baseline (a line can bow). */
const LINE_REACH = 40
/** « jwpub.org », the domain of most brothers' e-mails, comes out as « iwpub » or « ijwpub » when the « j » blurs. */
const JW_DOMAIN_MISREAD = /@i?[ij]wpub\./
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/

const mend = (text: string) => text.replace(JW_DOMAIN_MISREAD, '@jwpub.')
const round = (value: number) => Math.round(value * 100) / 100

/** The pages to recognise from their picture: a picture without text, or text partly drawn as outlines. */
export function pagesToRecognise(pages: PdfPageLayout[]): number[] {
  return pages.flatMap((page, index) => {
    if (page.boxes.length === 0) return (page.images ?? 0) > 0 ? [index] : []
    return hasDrawnText([page]) ? [index] : []
  })
}

/** The page with its text replaced by the recognised words, drawn at `dpi`; its drawn shapes stay. */
export function ocrPageLayout(page: PdfPageLayout, words: OcrWord[], dpi = OCR_DPI): PdfPageLayout {
  const points = (pixels: number) => round((pixels * 72) / dpi)
  const boxes: PdfTextBox[] = words
    .filter(word => {
      const text = word.text.trim()
      return text !== '' && !BULLET.test(text) && !(text.length === 1 && word.confidence < DOUBTFUL)
    })
    .map(word => ({
      text: mend(word.text.trim()),
      x: points(word.bbox.x0),
      // An underline stretches a word's own box: its line's bottom is the baseline the line's words share.
      y: round(page.height - points(Math.min(word.lineBottom, word.bbox.y1 + LINE_REACH))),
      width: points(word.bbox.x1 - word.bbox.x0),
      height: points(word.bbox.y1 - word.bbox.y0),
      font: 'ocr',
    }))
  return { ...page, boxes }
}

/** How much of a list a read found: each speaker's name, phones, e-mails and talks. */
export function fieldsRead(list: ParsedSpeakerList): number {
  return list.speakers.reduce(
    (total, speaker) =>
      total +
      1 +
      [speaker.phone, speaker.phone2, speaker.email, speaker.email2].filter(value => value.trim() !== '').length +
      speaker.talks.length,
    0,
  )
}

/**
 * Which read to keep: the picture's only when it finds more than the text. A page wrongly taken for drawn keeps its
 * text, which reads e-mails better than any picture.
 */
export function preferredRead(text: ParsedSpeakerList, image: ParsedSpeakerList): 'text' | 'image' {
  return fieldsRead(image) > fieldsRead(text) ? 'image' : 'text'
}

/** The e-mails the engine was unsure of, as the reader will have read them: to check against the PDF. */
export function doubtfulEmails(words: OcrWord[]): string[] {
  return words.flatMap(word => {
    if (word.confidence >= DOUBTFUL) return []
    const email = EMAIL.exec(mend(word.text))?.[0]
    return email ? [email] : []
  })
}
