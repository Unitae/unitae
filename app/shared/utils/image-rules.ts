// What the picture of a page shows beyond its words: how far a scan is tilted, and the horizontal rules drawn on it —
// a scanned table's borders, which a scan gives as pixels where a PDF gives drawn paths. Read from the RGBA pixels of
// a canvas. Pure.

/** A rule's box in pixels from the image's top-left: x0, y0 inclusive; x1, y1 exclusive. */
export interface ImageRule {
  x0: number
  x1: number
  y0: number
  y1: number
}

/** Darker than this (0–255) is ink: black and the grey of a light rule, not a header's pale shading. */
const INK = 180
/** A gap this short (pixels) in a line is a speck the scan missed, or the white beside a crossing line. */
const SPECK = 3
/** Thicker than this (pixels) is a filled block, not a rule: about 3 pt at 300 dpi. */
const MAX_THICKNESS = 12
/** A scan is rarely straight: a rule may step down this much (2°) along its length and still be one rule. */
const SKEW = 0.035
/** A row holds pieces of a tilted rule at least this long (pixels, 40 pt at 300 dpi): letters are shorter. */
const PIECE = 166

const lumaAt = (pixels: Uint8ClampedArray, at: number) =>
  0.299 * (pixels[at] ?? 255) + 0.587 * (pixels[at + 1] ?? 255) + 0.114 * (pixels[at + 2] ?? 255)

interface Run {
  x0: number
  x1: number
}

function inkRunsOfRow(pixels: Uint8ClampedArray, width: number, y: number, minLength: number): Run[] {
  const runs: Run[] = []
  let start = -1
  let lastInk = -SPECK - 2
  for (let x = 0; x < width; x += 1) {
    if (lumaAt(pixels, (y * width + x) * 4) >= INK) continue
    if (x - lastInk > SPECK + 1) {
      if (start !== -1 && lastInk + 1 - start >= minLength) runs.push({ x0: start, x1: lastInk + 1 })
      start = x
    }
    lastInk = x
  }
  if (start !== -1 && lastInk + 1 - start >= minLength) runs.push({ x0: start, x1: lastInk + 1 })
  return runs
}

/** Two pieces of one rule: overlapping, or end to end as a tilted rule steps from one row to the next. */
const continues = (a: Run, b: Run) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) >= -(SPECK + 1)

/**
 * The long thin ink lines across the image, top to bottom: pieces in consecutive rows that continue one another, at
 * least `minLength` pixels long, and no thicker than a rule once their tilt is allowed for.
 */
export function horizontalRules(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  { minLength }: { minLength: number },
): ImageRule[] {
  const open: ImageRule[] = []
  const done: ImageRule[] = []
  for (let y = 0; y < height; y += 1) {
    const runs = inkRunsOfRow(pixels, width, y, Math.min(PIECE, minLength))
    // A rule still open on the row above goes on with a piece it continues; one with none is finished.
    for (const rule of open.splice(0)) {
      const next = runs.findIndex(run => continues(run, rule))
      if (next === -1) done.push(rule)
      else {
        const [run] = runs.splice(next, 1)
        if (run) open.push({ x0: Math.min(rule.x0, run.x0), x1: Math.max(rule.x1, run.x1), y0: rule.y0, y1: y + 1 })
      }
    }
    open.push(...runs.map(run => ({ ...run, y0: y, y1: y + 1 })))
  }
  return [...done, ...open]
    .filter(rule => rule.x1 - rule.x0 >= minLength && rule.y1 - rule.y0 <= MAX_THICKNESS + (rule.x1 - rule.x0) * SKEW)
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
}

/** Tilts tried, in degrees either way: a scan fed by hand rarely goes past this. */
const MAX_TILT = 3
const TILT_STEP = 0.1
/** One pixel in this many along each row is enough to see where the lines of text run; every row counts. */
const SAMPLE = 4

/** The ink pixels, one in SAMPLE along each row. */
function inkOf(pixels: Uint8ClampedArray, width: number, height: number): [number, number][] {
  const ink: [number, number][] = []
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += SAMPLE) if (lumaAt(pixels, (y * width + x) * 4) < INK) ink.push([x, y])
  return ink
}

/** How sharply the ink gathers into rows once the page is turned back by `tilt`: the lines of text and the rules. */
function sharpness(ink: [number, number][], tilt: number, rows: Float64Array, offset: number): number {
  const slope = Math.tan((tilt * Math.PI) / 180)
  rows.fill(0)
  // Each ink pixel falls on the row it would have on a straight page.
  for (const [x, y] of ink) rows[Math.round(y - x * slope) + offset] += 1
  let total = 0
  for (const count of rows) total += count * count
  return total
}

/**
 * How far the page's lines of text and rules are tilted, in degrees (positive: they go down to the right). The tilt
 * at which the ink gathers into the sharpest rows is the page's.
 */
export function tiltOf(pixels: Uint8ClampedArray, width: number, height: number): number {
  const ink = inkOf(pixels, width, height)
  if (ink.length === 0) return 0
  const offset = Math.ceil(Math.tan((MAX_TILT * Math.PI) / 180) * width) + 1
  const rows = new Float64Array(height + 2 * offset)
  let best = { tilt: 0, sharpness: sharpness(ink, 0, rows, offset) }
  // From straight outwards: a tilt only wins by gathering the ink better than every straighter one.
  for (let step = 1; step <= Math.round(MAX_TILT / TILT_STEP); step += 1)
    for (const tilt of [step * TILT_STEP, -step * TILT_STEP]) {
      const score = sharpness(ink, tilt, rows, offset)
      if (score > best.sharpness) best = { tilt, sharpness: score }
    }
  return Math.round(best.tilt * 10) / 10
}

/** The picture turned back by `tilt` degrees (see tiltOf) around its centre, white where nothing was. */
export function straighten(pixels: Uint8ClampedArray, width: number, height: number, tilt: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixels.length).fill(255)
  const angle = (tilt * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const cx = width / 2
  const cy = height / 2
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      // Where this pixel of the straight page lies on the tilted one.
      const sx = Math.round(cos * (x - cx) - sin * (y - cy) + cx)
      const sy = Math.round(sin * (x - cx) + cos * (y - cy) + cy)
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue
      const from = (sy * width + sx) * 4
      const to = (y * width + x) * 4
      out[to] = pixels[from] ?? 255
      out[to + 1] = pixels[from + 1] ?? 255
      out[to + 2] = pixels[from + 2] ?? 255
      out[to + 3] = 255
    }
  return out
}
