import { AUTO_FIT_SIZES } from './sheet-page'

// Picking the text size of a sheet that fits itself: the largest size that keeps it on the fewest pages. A sheet
// that shrinks does not always lose a page (a row can wrap less while a rule takes its place), so every size is
// measured, not only the smallest.

/**
 * The largest of `sizes` (pt) at which `pagesAt` gives the fewest pages of all of them. Ties go to the larger size.
 * When no size fits on one page, the fewest is the least of several, not one: the largest size reaching it wins.
 */
export function fewestPagesSize(pagesAt: (size: number) => number, sizes: readonly number[] = AUTO_FIT_SIZES): number {
  if (sizes.length === 0) throw new RangeError('fewestPagesSize needs at least one size')
  const largestFirst = [...sizes].sort((a, b) => b - a)
  const counts = largestFirst.map(size => pagesAt(size))
  return largestFirst[counts.indexOf(Math.min(...counts))]
}

/**
 * How many pages the rows take when they are set one under the other, each kept whole: a row that does not fit the
 * rest of its page opens the next one, and a row taller than a page sits alone on one. The first page may be shorter
 * than the others (it carries the masthead). Never fewer than one page.
 */
export function countPages(rowHeights: readonly number[], firstPageHeight: number, pageHeight: number): number {
  let pages = 1
  let room = firstPageHeight
  let rowsOnPage = 0
  for (const height of rowHeights) {
    if (rowsOnPage > 0 && height > room) {
      pages += 1
      room = pageHeight
      rowsOnPage = 0
    }
    room -= height
    rowsOnPage += 1
  }
  return pages
}
