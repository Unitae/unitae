import { describe, expect, it } from 'vitest'
import { forEveryone } from './for-everyone'

// A document as it prints: the events for everyone only. The viewer offers its sheet by this.

describe('forEveryone', () => {
  it('leaves out a programme’s events that are for some only', () => {
    const data = {
      type: 'programme',
      events: [{ id: 1, restricted: false }, { id: 2, restricted: true }, { id: 3 }],
      showServices: true,
    }
    expect(forEveryone(data)).toEqual({
      type: 'programme',
      events: [{ id: 1, restricted: false }, { id: 3 }],
      showServices: true,
    })
  })

  it('leaves out the restricted events of an events list', () => {
    const row = (id: number, restricted: boolean) => ({ id, restricted })
    const data = {
      type: 'events-list',
      plan: {
        rows: [row(1, true), row(2, false), row(3, true)],
        text: [{ id: 0, kind: 'paragraph' as const, text: 'Sous réserve.' }],
      },
    }
    expect(forEveryone(data).plan).toEqual({
      rows: [row(2, false)],
      text: [{ id: 0, kind: 'paragraph', text: 'Sous réserve.' }],
    })
  })

  it('leaves any other document as it is', () => {
    const data = { type: 'organigram', tree: [] }
    expect(forEveryone(data)).toBe(data)
  })
})
