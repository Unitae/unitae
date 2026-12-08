import { describe, expect, it } from 'vitest'
import { countPages, fewestPagesSize } from './sheet-fit'

describe('fewestPagesSize', () => {
  it('keeps the largest size when it already fits the fewest pages', () => {
    expect(fewestPagesSize(() => 1)).toBe(12)
  })

  it('takes the largest size that needs the fewest pages, when a smaller one is needed', () => {
    // 12 pt and 11.5 pt need two pages, 11 pt and below fit on one.
    const pages = (size: number) => (size >= 11.5 ? 2 : 1)
    expect(fewestPagesSize(pages)).toBe(11)
  })

  it('does not assume that a smaller size loses a page', () => {
    // Smaller text can wrap into more pages: the fewest is at 11 pt, not at the smallest size.
    const pagesBySize: Record<number, number> = { 12: 3, 11.5: 3, 11: 2, 10.5: 2, 10: 2, 9.5: 3, 9: 3 }
    expect(fewestPagesSize(size => pagesBySize[size])).toBe(11)
  })

  it('never fits one page: gives the largest size among those with the fewest', () => {
    expect(fewestPagesSize(() => 4)).toBe(12)
  })

  it('reads the sizes it is given, largest first, whatever their order', () => {
    expect(fewestPagesSize(size => (size > 10 ? 2 : 1), [9, 10.5, 11, 9.5])).toBe(9.5)
  })

  it('refuses an empty list of sizes', () => {
    expect(() => fewestPagesSize(() => 1, [])).toThrow(RangeError)
  })
})

describe('countPages', () => {
  it('fits rows that together stay within the first page', () => {
    expect(countPages([10, 10, 10], 40, 100)).toBe(1)
  })

  it('opens a page when the next row no longer fits, and keeps a row whole', () => {
    // First page 40 high holds 30 of rows; the 20 does not fit its rest, so the page turns.
    expect(countPages([15, 15, 20], 40, 100)).toBe(2)
  })

  it('uses the shorter first page, then the full pages', () => {
    const rows = [30, 30, 30, 30, 30, 30]
    expect(countPages(rows, 70, 100)).toBe(3)
    expect(countPages(rows, 100, 100)).toBe(2)
  })

  it('gives a row taller than a page a page to itself', () => {
    expect(countPages([10, 300, 10], 100, 100)).toBe(3)
  })

  it('is one page for no rows', () => {
    expect(countPages([], 100, 100)).toBe(1)
  })
})
