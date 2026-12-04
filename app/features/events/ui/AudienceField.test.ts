import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AudienceField } from './AudienceField'

// « Pour qui » sends its value where it must (D81): always on something new, which is created as it was shown; on an
// edit form only once changed, so that a page opened before someone else changed it never puts the old value back.

const CHOICES = { groups: [{ id: 2, name: 'Nord' }], roles: [], people: [] }
const NORD = { restricted: true, groups: [2], roles: [], members: [] }
const render = (props: Partial<Parameters<typeof AudienceField>[0]>) =>
  renderToStaticMarkup(createElement(AudienceField, { choices: CHOICES, defaultValue: NORD, ...props }))

describe('AudienceField', () => {
  it('sends nothing on an edit form while untouched', () => {
    expect(render({})).not.toContain('name="audience"')
  })

  it('sends what it shows on something new', () => {
    const html = render({ sendAlways: true })
    expect(html).toContain('name="audience"')
    expect(html).toContain('NORD')
  })
})
