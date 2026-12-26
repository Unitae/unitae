import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { type BreadcrumbEntry, PageBreadcrumb } from './PageBreadcrumb'

// The widths themselves are the browser's: what a test can pin is which crumb gives way at which step.
const TIGHT = 'md:@max-[12rem]:hidden'
const NARROW = 'md:@max-sm:hidden'
const ITEM = /<li class="([^"]*)">/g

/** For each crumb, the step it gives way at: `narrow`, `tight`, or `stays`. */
function steps(items: BreadcrumbEntry[]) {
  const html = renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: ['/nowhere'] }, createElement(PageBreadcrumb, { items })),
  )
  return [...html.matchAll(ITEM)].map(([, classes = '']) =>
    classes.includes(NARROW) ? 'narrow' : classes.includes(TIGHT) ? 'tight' : 'stays',
  )
}

describe('PageBreadcrumb in a bar short of room', () => {
  it('keeps the nearest ancestor with a link the longest: the way back', () => {
    expect(steps([{ label: 'A' }, { label: 'B', to: '/b' }, { label: 'C', to: '/c' }, { label: 'Page' }])).toEqual([
      'narrow',
      'narrow',
      'stays',
      'tight',
    ])
  })

  it('keeps the page itself when no ancestor leads anywhere', () => {
    expect(steps([{ label: 'A' }, { label: 'Page' }])).toEqual(['narrow', 'stays'])
  })
})
