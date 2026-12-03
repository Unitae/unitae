import { describe, expect, it } from 'vitest'
import { forEveryone } from './for-everyone'

// A document as it prints: the events for everyone only (D80). The viewer offers its sheet by this.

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

  it('leaves out an events list’s, and the kinds left without one', () => {
    const entry = (id: number) => ({ id, title: null, when: [], fields: [] })
    const data = {
      type: 'events-list',
      plan: {
        groups: [
          { kindId: 1, name: 'Prédication', entries: [{ ...entry(1), restricted: true as const }, entry(2)] },
          { kindId: 2, name: 'Réunion des pionniers', entries: [{ ...entry(3), restricted: true as const }] },
        ],
        text: [{ id: 0, kind: 'paragraph' as const, text: 'Sous réserve.' }],
      },
    }
    expect(forEveryone(data).plan).toEqual({
      groups: [{ kindId: 1, name: 'Prédication', entries: [entry(2)] }],
      text: [{ id: 0, kind: 'paragraph', text: 'Sous réserve.' }],
    })
  })

  it('leaves any other document as it is', () => {
    const data = { type: 'organigram', tree: [] }
    expect(forEveryone(data)).toBe(data)
  })
})
