import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EventFacts } from './EventFacts'

// The event's answers under its title (D15): a stored value that is not what its sort expects (an older archive) is
// shown as text, never a broken date or a link that is not http(s).

const render = (facts: { name: string; type: string; value: string }[]) =>
  renderToStaticMarkup(createElement(EventFacts, { facts }))

describe('EventFacts', () => {
  it('writes a day out and links a web address', () => {
    const html = render([
      { name: 'Jusqu’au', type: 'date', value: '2027-04-01' },
      { name: 'Lien', type: 'link', value: 'https://zoom.us/j/1' },
    ])
    expect(html).toContain('2027')
    expect(html).not.toContain('2027-04-01')
    expect(html).toContain('href="https://zoom.us/j/1"')
  })

  it('shows a date that is none, or a link that is not http(s), as text', () => {
    const html = render([
      { name: 'Jusqu’au', type: 'date', value: 'bientôt' },
      { name: 'Lien', type: 'link', value: 'javascript:alert(1)' },
    ])
    expect(html).toContain('bientôt')
    expect(html).not.toContain('href=')
  })
})
