import { describe, expect, it } from 'vitest'
import { previewStateOf } from './use-live-preview'

const SAVED = { title: 'saved' }
const FRESH = { title: 'fresh' }

describe('previewStateOf', () => {
  it('shows the saved data while the choices equal the saved ones', () => {
    expect(previewStateOf({ saved: SAVED, savedKey: 'a', currentKey: 'a', answer: null })).toEqual({
      data: SAVED,
      status: 'saved',
    })
  })

  it('never shows the saved data once the choices differ from it', () => {
    expect(previewStateOf({ saved: SAVED, savedKey: 'a', currentKey: 'b', answer: null })).toEqual({
      data: null,
      status: 'pending',
    })
  })

  it('shows the answer for the choices now held', () => {
    const answer = { key: 'b', data: FRESH, reason: null }
    expect(previewStateOf({ saved: SAVED, savedKey: 'a', currentKey: 'b', answer })).toEqual({
      data: FRESH,
      status: 'ready',
    })
  })

  it('does not show an answer for earlier choices', () => {
    const answer = { key: 'a2', data: FRESH, reason: null }
    expect(previewStateOf({ saved: SAVED, savedKey: 'a', currentKey: 'b', answer })).toEqual({
      data: null,
      status: 'pending',
    })
  })

  it('says a refused answer gives nothing to show, for the choices now held', () => {
    const answer = { key: 'b', data: null, reason: 'nothing-chosen' }
    expect(previewStateOf({ saved: SAVED, savedKey: 'a', currentKey: 'b', answer })).toEqual({
      data: null,
      status: 'refused',
    })
  })

  it('goes back to the saved data when the saved choices are restored', () => {
    expect(
      previewStateOf({ saved: SAVED, savedKey: 'a', currentKey: 'a', answer: { key: 'b', data: FRESH, reason: null } }),
    ).toEqual({
      data: SAVED,
      status: 'saved',
    })
  })
})
