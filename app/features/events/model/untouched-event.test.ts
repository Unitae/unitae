import { describe, expect, it } from 'vitest'
import { isUntouched } from './untouched-event'

// The same test as UNTOUCHED_EVENT (spec §5.1a), for an event already read: created by the job, no attendance, not
// changed on its own, nothing it holds ever changed by a person.

const untouched = { origin: 'job', attendance: null, changedOnce: false, contentChangedAt: null }

describe('isUntouched', () => {
  it('takes an event the job created that nobody changed', () => {
    expect(isUntouched(untouched)).toBe(true)
  })

  it.each([
    ['made by a person', { origin: 'manual' }],
    ['restored', { origin: 'import' }],
    ['with attendance', { attendance: { id: 4 } }],
    ['changed on its own', { changedOnce: true }],
    ['whose content a person changed', { contentChangedAt: new Date('2026-12-01T10:00:00Z') }],
  ])('leaves out an event %s', (_name, change) => {
    expect(isUntouched({ ...untouched, ...change })).toBe(false)
  })
})
