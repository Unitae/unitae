import { describe, expect, it, vi } from 'vitest'
import { answerConditionally, ifNoneMatchHits, strongEtag } from './conditional-response.server'

const TAG_SHAPE = /^"[A-Za-z0-9_-]+"$/

describe('strongEtag', () => {
  it('gives the same quoted tag for the same value, whatever the order of its keys', () => {
    const a = strongEtag({ title: 'Annonces', data: { events: [1, 2] } })
    const b = strongEtag({ data: { events: [1, 2] }, title: 'Annonces' })

    expect(a).toBe(b)
    expect(a).toMatch(TAG_SHAPE)
  })

  it('gives a different tag when any field changes', () => {
    const base = { title: 'Annonces', data: { events: [1, 2] } }

    expect(strongEtag({ ...base, title: 'Autres' })).not.toBe(strongEtag(base))
    expect(strongEtag({ ...base, data: { events: [1, 3] } })).not.toBe(strongEtag(base))
  })

  it('reads dates as their instant', () => {
    expect(strongEtag({ at: new Date('2026-10-15T08:00:00Z') })).toBe(
      strongEtag({ at: new Date('2026-10-15T08:00:00Z') }),
    )
    expect(strongEtag({ at: new Date('2026-10-15T08:00:00Z') })).not.toBe(
      strongEtag({ at: new Date('2026-10-16T08:00:00Z') }),
    )
  })
})

describe('ifNoneMatchHits', () => {
  const tag = '"abc"'

  it('matches the tag among a list, and a weak copy of it', () => {
    expect(ifNoneMatchHits(`"zzz", ${tag}`, tag)).toBe(true)
    expect(ifNoneMatchHits(`W/${tag}`, tag)).toBe(true)
  })

  it('matches anything with *', () => {
    expect(ifNoneMatchHits('*', tag)).toBe(true)
  })

  it('does not match another tag, or no header', () => {
    expect(ifNoneMatchHits('"other"', tag)).toBe(false)
    expect(ifNoneMatchHits(null, tag)).toBe(false)
  })
})

describe('answerConditionally', () => {
  const etag = '"v1"'
  const render = () =>
    Promise.resolve(new Response('%PDF', { status: 200, headers: { 'Cache-Control': 'private, no-store' } }))

  it('answers 304 with the tag, without rendering, when the tag is current', async () => {
    const rendered = vi.fn(() => Promise.reject(new Error('rendered')))
    const request = new Request('http://localhost/pdf', { headers: { 'If-None-Match': etag } })

    const response = await answerConditionally(request, etag, rendered)

    expect(response.status).toBe(304)
    expect(response.headers.get('ETag')).toBe(etag)
    expect(response.headers.get('Cache-Control')).toBe('private, no-cache')
    expect(rendered).not.toHaveBeenCalled()
  })

  it('renders and tags the response when the tag is not current', async () => {
    const request = new Request('http://localhost/pdf', { headers: { 'If-None-Match': '"old"' } })

    const response = await answerConditionally(request, etag, render)

    expect(response.status).toBe(200)
    expect(response.headers.get('ETag')).toBe(etag)
    expect(response.headers.get('Cache-Control')).toBe('private, no-cache')
    expect(await response.text()).toBe('%PDF')
  })

  it('does not tag a failed render', async () => {
    const request = new Request('http://localhost/pdf')
    const failed = () => Promise.resolve(new Response('PDF generation failed', { status: 500 }))

    const response = await answerConditionally(request, etag, failed)

    expect(response.status).toBe(500)
    expect(response.headers.get('ETag')).toBeNull()
  })
})
