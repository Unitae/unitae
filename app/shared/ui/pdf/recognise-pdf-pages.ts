import { horizontalRules, straighten, tiltOf } from '~/shared/utils/image-rules'
import { MIN_RULE_LENGTH, OCR_SCALE, type OcrWord, type RecognisedPage } from '~/shared/utils/ocr-word'
import { loadPdfJs } from './load-pdfjs'

// Recognises the words in the picture of a PDF's pages, in the browser: each page drawn at 300 dpi (or as near as a
// browser can), straightened when
// a scan left it tilted, its rules found, then read by Tesseract (tesseract.js, French). Everything comes from the app's own files — the engine's worker, its WebAssembly
// core and the French data — so the picture never leaves the device and no outside server is called. Loaded only
// when a page needs it: a list written as text never downloads any of it.

const LSTM_ONLY = 1
/**
 * The longest side a page is drawn at, in pixels: an A4 page at 300 dpi is 3508. Some scanning apps make pages several
 * times that size, which a browser could not draw at 300 dpi.
 */
const MAX_SIDE = 3600
/** A scan tilted less than this (degrees) is read as it is: its lines drift less than the reader allows. */
const STRAIGHT_ENOUGH = 0.2
/** Starting the engine and reading one page each take a few seconds; past this, it is stuck and the caller moves on. */
const STEP_LIMIT_MS = 30_000

/** The step's result, or an error once it takes longer than STEP_LIMIT_MS: the engine can fail without answering. */
function inTime<T>(step: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`OCR: ${what} took too long`)), STEP_LIMIT_MS)
  })
  return Promise.race([step, late]).finally(() => clearTimeout(timer))
}

async function startEngine() {
  const [{ createWorker }, worker, core, french] = await Promise.all([
    import('tesseract.js'),
    import('tesseract.js/dist/worker.min.js?url'),
    // Every browser the app supports runs WebAssembly SIMD: the fastest core, with its WebAssembly inlined.
    import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'),
    import('@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz?url'),
  ])
  return createWorker('fra', LSTM_ONLY, {
    workerPath: worker.default,
    corePath: core.default,
    // The engine fetches `<langPath>/fra.traineddata.gz`: the build keeps that file's name (vite.config.ts).
    langPath: french.default.slice(0, french.default.lastIndexOf('/')),
    // A worker from the app's own file, which `worker-src 'self'` allows; a blob worker it would not.
    workerBlobURL: false,
    cacheMethod: 'none',
  })
}

type Recognised = Awaited<ReturnType<Awaited<ReturnType<typeof startEngine>>['recognize']>>

function wordsOf(result: Recognised): OcrWord[] {
  return (result.data.blocks ?? []).flatMap(block =>
    block.paragraphs.flatMap(paragraph =>
      paragraph.lines.flatMap(line =>
        line.words.map(word => ({
          text: word.text,
          confidence: word.confidence,
          bbox: word.bbox,
          lineBottom: line.bbox.y1,
        })),
      ),
    ),
  )
}

/** Straightens a scan's picture when it is tilted, and gives the rules drawn on it. */
function prepareScan(context: CanvasRenderingContext2D, width: number, height: number) {
  const image = context.getImageData(0, 0, width, height)
  const tilt = tiltOf(image.data, width, height)
  if (Math.abs(tilt) >= STRAIGHT_ENOUGH) {
    image.data.set(straighten(image.data, width, height, tilt))
    context.putImageData(image, 0, 0)
  }
  // A scan is measured as at 300 dpi, whatever its page size (speaker-list-ocr.ts).
  return horizontalRules(image.data, width, height, { minLength: Math.round(MIN_RULE_LENGTH * OCR_SCALE) })
}

/**
 * The words of each page asked for (0-based index), in the order asked. A scan (`scan`: no text on the page) is also
 * straightened and gives its rules; a page with text keeps its own drawn shapes, so its picture is left as drawn.
 */
export async function recognisePdfPages(
  data: ArrayBuffer,
  wanted: { index: number; scan: boolean }[],
): Promise<RecognisedPage[]> {
  const pdfjs = await loadPdfJs()
  const task = pdfjs.getDocument({ data })
  let engine: Awaited<ReturnType<typeof startEngine>> | null = null
  try {
    engine = await inTime(startEngine(), 'starting')
    const document = await task.promise
    const pages: RecognisedPage[] = []
    for (const { index, scan } of wanted) {
      const page = await document.getPage(index + 1)
      const [left = 0, bottom = 0, right = 0, top = 0] = page.view
      const scale = Math.min(OCR_SCALE, MAX_SIDE / Math.max(right - left, top - bottom))
      const viewport = page.getViewport({ scale })
      const canvas = window.document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      // Its pixels are read back once, to straighten it and find its rules.
      const context = canvas.getContext('2d', { willReadFrequently: true })
      // Null under memory pressure: the caller keeps the text read.
      if (!context) throw new Error(`Canvas 2D context unavailable (${canvas.width}x${canvas.height})`)
      await page.render({ canvasContext: context, canvas, viewport }).promise
      const rules = scan ? prepareScan(context, canvas.width, canvas.height) : []
      const words = wordsOf(await inTime(engine.recognize(canvas, {}, { blocks: true }), 'reading a page'))
      pages.push({ words, rules, scale })
      // Free the picture before the next page: a phone holds few of them.
      canvas.width = 0
      canvas.height = 0
    }
    return pages
  } finally {
    await engine?.terminate()
    await task.destroy()
  }
}
