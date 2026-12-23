import { readWorkbook, type WorkbookRead } from '~/features/workbook/model/workbook-parse'
import { extractPdfLayout } from '~/shared/ui/pdf/load-pdfjs'

// Reads a midweek workbook's PDF in the browser: its text laid out page by page, then the workbook read from it. No
// picture reading: a scanned workbook is refused by readWorkbook like any PDF without its text. The PDF never leaves
// the browser; only what the read keeps is posted.

export async function readWorkbookPdf(file: File): Promise<WorkbookRead> {
  // pdf.js hands the buffer to its worker: each read gets its own.
  const pages = await extractPdfLayout(await file.arrayBuffer())
  return readWorkbook(pages)
}
