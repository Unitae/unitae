import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import logger from '~/shared/infra/logger.server'
import { getBoardFileBuffer } from './document-storage.server'

const execFileAsync = promisify(execFile)

const THUMBNAIL_WIDTH = 300
// A crafted PDF can make poppler run for a long time: the render is killed after RENDER_TIMEOUT_MS rather than
// keeping one of the thumbnail worker's slots busy. SIGKILL, since a process stuck in a render may ignore SIGTERM and
// Node waits for the child to close.
const RENDER_TIMEOUT_MS = 30_000

export async function generateThumbnail(pdfStorageKey: string): Promise<Buffer | null> {
  let tempDir: string | null = null

  try {
    const pdfBuffer = await getBoardFileBuffer(pdfStorageKey)
    if (!pdfBuffer) return null

    tempDir = await mkdtemp(join(tmpdir(), 'unitae-thumb-'))
    const pdfPath = join(tempDir, 'input.pdf')
    const outputPrefix = join(tempDir, 'thumb')

    await writeFile(pdfPath, pdfBuffer)

    // pdftoppm renders PDF page to image — first page only (-l 1 -f 1)
    await execFileAsync(
      'pdftoppm',
      ['-png', '-f', '1', '-l', '1', '-scale-to', String(THUMBNAIL_WIDTH), '-singlefile', pdfPath, outputPrefix],
      { timeout: RENDER_TIMEOUT_MS, killSignal: 'SIGKILL' },
    )

    const thumbnailPath = `${outputPrefix}.png`
    return await readFile(thumbnailPath)
  } catch (error) {
    // The logger keeps an error's message and stack only: say whether the render was killed for its time.
    const killed = typeof error === 'object' && error != null && 'killed' in error && error.killed === true
    logger.error('Failed to generate PDF thumbnail', { error, pdfStorageKey, timedOut: killed })
    return null
  } finally {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {})
    }
  }
}
