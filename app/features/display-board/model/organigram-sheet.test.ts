import { describe, expect, it } from 'vitest'
import { organigramTree } from '~/features/display-board/ui/dynamic/pdf/__fixtures__/board-sheets'
import { fitOrganigramSheet } from './organigram-sheet'
import { AUTO_FIT_SIZES } from './sheet-page'
import type { TextMeasurer } from './sheet-text'

// Widths of a fixed-width stand-in font; the real sheet measures with the face react-pdf sets it in.
const measurer: TextMeasurer = {
  width: (text, weight) => text.length * (weight === 'bold' ? 0.58 : 0.5),
  baseline: 0.935,
}

describe('fitOrganigramSheet', () => {
  it('picks a text size from the sheet sizes, on one page for the standard chart', () => {
    const fit = fitOrganigramSheet({ tree: organigramTree(), layout: 'leader', measurer })

    expect(AUTO_FIT_SIZES).toContain(fit.size)
    expect(fit.pages).toBe(1)
    expect(fit.fits).toBe(true)
  })

  it('reserves the tallest committee label on every post, so their names line up', () => {
    const fit = fitOrganigramSheet({ tree: organigramTree(), layout: 'chart', measurer })

    expect(fit.labelLines).toBeGreaterThanOrEqual(1)
  })

  it('runs a congregation three times the size over the pages it needs', () => {
    const fit = fitOrganigramSheet({ tree: organigramTree(3), layout: 'leader', measurer })

    expect(fit.pages).toBeGreaterThan(1)
    expect(fit.size).toBeLessThanOrEqual(11.5)
  })
})
