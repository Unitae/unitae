import {
  doubtfulEmails,
  ocrPageLayout,
  pagesToRecognise,
  preferredRead,
} from '~/features/speakers/model/speaker-list-ocr'
import { type ParsedSpeakerList, readSpeakerList } from '~/features/speakers/model/speaker-list-parse'
import { extractPdfLayout } from '~/shared/ui/pdf/load-pdfjs'
import { hasDrawnText } from '~/shared/utils/pdf-layout'

// Reads a received list's PDF in the browser: its text, and the picture of the pages that hold none or hold some
// drawn as outlines. The picture's read is kept only when it finds more than the text's (preferredRead).

export interface ReceivedListRead {
  list: ParsedSpeakerList
  /** Part of the PDF is drawn as outlines and the picture did not read it either. */
  drawn: boolean
  /** The picture had to be read and could not be, whatever the PDF: some lines may be missing. */
  imageFailed: boolean
  /** The list comes from the picture of its pages. */
  fromImage: boolean
  /** The e-mails read from the picture that the engine doubted. */
  doubtful: string[]
}

export async function readReceivedList(file: File, onRecognising: () => void): Promise<ReceivedListRead> {
  // pdf.js hands the buffer to its worker: each read gets its own.
  const pages = await extractPdfLayout(await file.arrayBuffer())
  const text = readSpeakerList(pages)
  const asText = { list: text, drawn: hasDrawnText(pages), imageFailed: false, fromImage: false, doubtful: [] }
  const wanted = pagesToRecognise(pages)
  if (wanted.length === 0) return asText

  onRecognising()
  try {
    const { recognisePdfPages } = await import('~/shared/ui/pdf/recognise-pdf-pages')
    const read = await recognisePdfPages(
      await file.arrayBuffer(),
      wanted.map(index => ({ index, scan: pages[index]?.boxes.length === 0 })),
    )
    const recognised = pages.map((page, index) => {
      const at = wanted.indexOf(index)
      return at === -1 ? page : ocrPageLayout(page, read[at] ?? { words: [], rules: [], scale: 1 })
    })
    const image = readSpeakerList(recognised)
    if (preferredRead(text, image) === 'text') return asText
    return {
      list: image,
      drawn: false,
      imageFailed: false,
      fromImage: true,
      doubtful: doubtfulEmails(read.flatMap(each => each.words)),
    }
  } catch (failure) {
    // The engine could not run (memory, a file it could not fetch, a step too long): the text read stands, and the
    // screen says so instead of blaming the PDF.
    // biome-ignore lint/suspicious/noConsole: no client error reporter exists, the console is the only trace
    console.error('The image of a received list could not be read', failure)
    return { ...asText, imageFailed: true }
  }
}
