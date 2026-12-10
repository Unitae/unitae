import { OCR_DPI, type OcrWord } from '~/shared/utils/ocr-word'
import { loadPdfJs } from './load-pdfjs'

// Recognises the words in the picture of a PDF's pages, in the browser: each page drawn at 300 dpi, then read by
// Tesseract (tesseract.js, French). Everything comes from the app's own files — the engine's worker, its WebAssembly
// core and the French data — so the picture never leaves the device and no outside server is called. Loaded only
// when a page needs it: a list written as text never downloads any of it.

const LSTM_ONLY = 1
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

/** The words of each page asked for (0-based), in the order asked. */
export async function recognisePdfPages(data: ArrayBuffer, pageIndexes: number[]): Promise<OcrWord[][]> {
  const pdfjs = await loadPdfJs()
  const task = pdfjs.getDocument({ data })
  let engine: Awaited<ReturnType<typeof startEngine>> | null = null
  try {
    engine = await inTime(startEngine(), 'starting')
    const document = await task.promise
    const pages: OcrWord[][] = []
    for (const index of pageIndexes) {
      const page = await document.getPage(index + 1)
      const viewport = page.getViewport({ scale: OCR_DPI / 72 })
      const canvas = window.document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const context = canvas.getContext('2d')
      // Null under memory pressure: the caller keeps the text read.
      if (!context) throw new Error(`Canvas 2D context unavailable (${canvas.width}x${canvas.height})`)
      await page.render({ canvasContext: context, canvas, viewport }).promise
      pages.push(wordsOf(await inTime(engine.recognize(canvas, {}, { blocks: true }), 'reading a page')))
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
