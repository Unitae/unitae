import { type PdfPageLayout, readPdfLayout } from '~/shared/utils/pdf-layout'

// Loads pdf.js in the browser with its worker and the polyfills older engines need. Shared by the board's PDF viewer
// and the external speakers list import, which reads a received PDF's layout.

export async function loadPdfJs() {
  await import('./pdf-globals-shim')
  await import('./pdf-upsert-shim')
  await import('es-arraybuffer-base64/auto')
  const pdfjs = await import('pdfjs-dist')
  const workerSrc = (await import('./pdf-worker?worker&url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc
  return pdfjs
}

/** Every page's positioned text and drawn shapes (see `readPdfLayout`). A scanned PDF gives pages without text. */
export async function extractPdfLayout(data: ArrayBuffer): Promise<PdfPageLayout[]> {
  const pdfjs = await loadPdfJs()
  const task = pdfjs.getDocument({ data })
  try {
    return await readPdfLayout(await task.promise, pdfjs.OPS)
  } finally {
    await task.destroy()
  }
}
