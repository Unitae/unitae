import { OCR_SCALE, type OcrWord, type RecognisedPage } from '~/shared/utils/ocr-word'
import { hasDrawnText, type PdfPageLayout, type PdfTextBox } from '~/shared/utils/pdf-layout'
import { partsOf } from './speaker-list-line'
import type { ParsedSpeakerList } from './speaker-list-parse'

// A received list read from the picture of its pages, for the pages a PDF does not give as text: a scan, or a page
// partly drawn as outlines. The words the engine recognises become text boxes like the ones pdf.js gives, so the
// same layout reader and parser read them; nothing here touches a list written as text. Pure: the recognition itself
// runs in the browser (shared/ui/pdf/recognise-pdf-pages.ts).

/** Below this, the engine doubts the word: a lone letter is then a bullet or a speck, an e-mail worth checking. */
const DOUBTFUL = 60
/** A bullet sign, dropped wherever it stands. */
const BULLET = /^[•·●◦▪■]$/
/**
 * A bullet also comes out as a lone « e » or « o », whatever the engine's confidence. Both are words in Portuguese
 * (« Silva e Costa »), so only one between a name and a phone or an e-mail is taken for the bullet it is.
 */
const BULLET_LETTER = /^[eo]$/
const NAME_WORD = /^[^\d@]*\p{L}[^\d@]*$/u
const CONTACT_WORD = /^[+\d]|@/
/** How far below its own box a word's line may end and still be its baseline (a line can bow). */
const LINE_REACH = 40
/** « jwpub.org », the domain of most brothers' e-mails, comes out as « iwpub » or « ijwpub » when the « j » blurs. */
const JW_DOMAIN_MISREAD = /@i?[ij]wpub\./

const mend = (text: string) => text.replace(JW_DOMAIN_MISREAD, '@jwpub.')
const round = (value: number) => Math.round(value * 100) / 100

/** The pages to recognise from their picture: a picture without text, or text partly drawn as outlines. */
export function pagesToRecognise(pages: PdfPageLayout[]): number[] {
  return pages.flatMap((page, index) => {
    if (page.boxes.length === 0) return (page.images ?? 0) > 0 ? [index] : []
    return hasDrawnText([page]) ? [index] : []
  })
}

/** A bullet read as a sign or a letter, or a lone sign the engine doubts: no part of what the list says. */
function isNoise(word: OcrWord, before: OcrWord | undefined, after: OcrWord | undefined): boolean {
  const text = word.text.trim()
  if (text === '' || BULLET.test(text)) return true
  const sameLine = (other: OcrWord | undefined) => other?.lineBottom === word.lineBottom
  if (
    BULLET_LETTER.test(text) &&
    sameLine(before) &&
    sameLine(after) &&
    NAME_WORD.test(before?.text.trim() ?? '') &&
    CONTACT_WORD.test(after?.text.trim() ?? '')
  )
    return true
  return text.length === 1 && word.confidence < DOUBTFUL
}

/**
 * The page with its text replaced by the recognised words, drawn at `scale` pixels per point. A scan takes the rules
 * found in its picture as its drawn shapes, so its table's rows are told apart as a PDF's are; a page with text keeps
 * its own. A scan's page size says nothing (some apps make pages several times A4): it is measured as at 300 dpi, so
 * its text has the sizes the reader expects.
 */
export function ocrPageLayout(page: PdfPageLayout, { words, rules, scale }: RecognisedPage): PdfPageLayout {
  const scan = page.boxes.length === 0
  const unit = scan ? OCR_SCALE : scale
  const points = (pixels: number) => round(pixels / unit)
  const size = scan
    ? { width: round((page.width * scale) / OCR_SCALE), height: round((page.height * scale) / OCR_SCALE) }
    : { width: page.width, height: page.height }
  const boxes: PdfTextBox[] = words
    .filter((word, index) => !isNoise(word, words[index - 1], words[index + 1]))
    .map(word => ({
      text: mend(word.text.trim()),
      x: points(word.bbox.x0),
      // An underline stretches a word's own box: its line's bottom is the baseline the line's words share.
      y: round(size.height - points(Math.min(word.lineBottom, word.bbox.y1 + LINE_REACH))),
      width: points(word.bbox.x1 - word.bbox.x0),
      height: points(word.bbox.y1 - word.bbox.y0),
      font: 'ocr',
    }))
  if (!scan) return { ...page, boxes }
  // A 1 pt line through each rule's middle: its thickness was judged on the picture, a tilt left in it aside.
  const shapes = rules.map(rule => ({
    x: points(rule.x0),
    y: round(size.height - points((rule.y0 + rule.y1) / 2) - 0.5),
    width: points(rule.x1 - rule.x0),
    height: 1,
  }))
  return { ...page, ...size, boxes, shapes }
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
    // Read with the parser's own reading of e-mails, so the mark finds the e-mail as it was read.
    return word.confidence < DOUBTFUL ? partsOf(mend(word.text.trim())).emails : []
  })
}
