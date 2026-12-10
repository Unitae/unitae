import { describe, expect, it } from 'vitest'
import { horizontalRules, straighten, tiltOf } from './image-rules'

const WHITE = 255

/** A white RGBA image with dark boxes painted on it (x0, y0 inclusive; x1, y1 exclusive). */
function image(width: number, height: number, boxes: [number, number, number, number, number?][]): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4).fill(WHITE)
  for (const [x0, y0, x1, y1, grey = 0] of boxes)
    for (let y = y0; y < y1; y += 1)
      for (let x = x0; x < x1; x += 1) pixels.set([grey, grey, grey, 255], (y * width + x) * 4)
  return pixels
}

describe('horizontalRules', () => {
  it('finds a table’s borders: long thin lines, one per border however thick', () => {
    const pixels = image(400, 300, [
      [20, 50, 380, 53],
      [20, 150, 380, 152],
      [20, 250, 380, 254],
    ])

    expect(horizontalRules(pixels, 400, 300, { minLength: 200 })).toEqual([
      { x0: 20, x1: 380, y0: 50, y1: 53 },
      { x0: 20, x1: 380, y0: 150, y1: 152 },
      { x0: 20, x1: 380, y0: 250, y1: 254 },
    ])
  })

  it('reads a border crossed by the columns’ lines, or with a speck missing, as one line', () => {
    const pixels = image(400, 100, [
      [20, 50, 200, 52],
      [202, 50, 380, 52],
      // A column's line crosses it.
      [150, 10, 152, 90],
    ])

    expect(horizontalRules(pixels, 400, 100, { minLength: 200 })).toEqual([{ x0: 20, x1: 380, y0: 50, y1: 52 }])
  })

  it('follows a border tilted as a scan leaves it, a step down every 180 pixels', () => {
    // A 2-pixel line tilted by about 0.3°: no row holds more than two of its pieces.
    const steps: [number, number, number, number][] = Array.from({ length: 4 }, (_, i) => [
      20 + i * 180,
      50 + i,
      200 + i * 180,
      52 + i,
    ])

    expect(horizontalRules(image(800, 100, steps), 800, 100, { minLength: 600 })).toEqual([
      { x0: 20, x1: 740, y0: 50, y1: 55 },
    ])
  })

  it('finds a grey border, as a scan prints a light rule', () => {
    expect(horizontalRules(image(400, 100, [[20, 50, 380, 52, 140]]), 400, 100, { minLength: 200 })).toHaveLength(1)
  })

  it('finds no rule in text, a short underline, a filled block or a pale shading', () => {
    const letters: [number, number, number, number][] = Array.from({ length: 30 }, (_, i) => [
      20 + i * 12,
      20,
      28 + i * 12,
      40,
    ])
    const pixels = image(400, 300, [
      ...letters,
      // An underlined e-mail.
      [20, 60, 140, 62],
      // A filled card, too thick for a rule.
      [20, 100, 380, 160],
      // A header's pale shading.
      [20, 200, 380, 230, 230],
    ])

    expect(horizontalRules(pixels, 400, 300, { minLength: 200 })).toEqual([])
  })
})

/** Lines of 2-pixel ink across a 600 × 400 page, every 40 pixels, going down by `slope` per pixel to the right. */
function tiltedLines(slope: number): Uint8ClampedArray {
  const boxes: [number, number, number, number][] = []
  for (let top = 60; top < 340; top += 40)
    for (let x = 40; x < 560; x += 1) {
      const y = Math.round(top + (x - 300) * slope)
      boxes.push([x, y, x + 1, y + 2])
    }
  return image(600, 400, boxes)
}

describe('tiltOf', () => {
  it('reads a straight page as straight', () => {
    expect(tiltOf(tiltedLines(0), 600, 400)).toBe(0)
  })

  it('reads how far the lines go down to the right, or up', () => {
    // To the nearest tenth of a degree, give or take one.
    expect(Math.abs(tiltOf(tiltedLines(Math.tan((1.2 * Math.PI) / 180)), 600, 400) - 1.2)).toBeLessThan(0.11)
    expect(Math.abs(tiltOf(tiltedLines(Math.tan((-0.7 * Math.PI) / 180)), 600, 400) + 0.7)).toBeLessThan(0.11)
  })

  it('reads a blank page as straight', () => {
    expect(tiltOf(image(600, 400, []), 600, 400)).toBe(0)
  })
})

describe('straighten', () => {
  it('turns a tilted page back, so its rules read straight', () => {
    const tilted = tiltedLines(Math.tan((1.5 * Math.PI) / 180))
    const tilt = tiltOf(tilted, 600, 400)

    const straight = straighten(tilted, 600, 400, tilt)

    expect(tiltOf(straight, 600, 400)).toBe(0)
    const rules = horizontalRules(straight, 600, 400, { minLength: 400 })
    expect(rules).toHaveLength(7)
    expect(rules.every(rule => rule.y1 - rule.y0 <= 4)).toBe(true)
  })
})
