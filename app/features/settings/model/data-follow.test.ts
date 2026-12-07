import { describe, expect, it } from 'vitest'
import { followKey, isFollowing, withLiveProgress } from './data-follow'

const job = (state: string, id = 'job-1', progress = 0) => ({ id, state, progress })

describe('isFollowing', () => {
  it('follows a job until it ends, completed or failed', () => {
    expect(isFollowing({ exportJob: job('active'), importJob: null, check: null })).toBe(true)
    expect(isFollowing({ exportJob: job('completed'), importJob: null, check: null })).toBe(false)
    expect(isFollowing({ exportJob: null, importJob: job('failed'), check: null })).toBe(false)
  })

  it('follows an archive while it is being checked, and not once the check has an answer', () => {
    expect(isFollowing({ exportJob: null, importJob: null, check: { state: 'checking' } })).toBe(true)
    expect(isFollowing({ exportJob: null, importJob: null, check: { state: 'ready' } })).toBe(false)
    expect(isFollowing({ exportJob: null, importJob: null, check: { state: 'not-started' } })).toBe(false)
  })
})

describe('followKey', () => {
  it('changes when a followed state changes, and not with the progress alone', () => {
    const before = followKey({ exportJob: job('active', 'job-1', 10), importJob: null, check: null })
    expect(followKey({ exportJob: job('active', 'job-1', 60), importJob: null, check: null })).toBe(before)
    expect(followKey({ exportJob: job('completed'), importJob: null, check: null })).not.toBe(before)
  })
})

describe('withLiveProgress', () => {
  it('takes the progress of the same job, and keeps the page’s job otherwise', () => {
    const shown = job('active', 'job-1', 10)
    expect(withLiveProgress(shown, job('active', 'job-1', 75))).toEqual({ ...shown, progress: 75 })
    expect(withLiveProgress(shown, job('active', 'job-2', 75))).toBe(shown)
    expect(withLiveProgress(shown, null)).toBe(shown)
    expect(withLiveProgress(null, job('active', 'job-1', 75))).toBeNull()
  })
})
