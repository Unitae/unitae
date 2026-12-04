import { describe, expect, it } from 'vitest'

import { mayOpenEvent, maySeeSchedule, schedulePublishAction } from './programme-access'

describe('mayOpenEvent', () => {
  const none = { canEdit: false, canPublish: false, canAssign: false, canAssignService: false }

  it('opens a published programme to every reader', () => {
    expect(mayOpenEvent('released', none)).toBe(true)
  })

  it('opens a draft only to someone who may act on it', () => {
    expect(mayOpenEvent('draft', none)).toBe(false)
    expect(mayOpenEvent('draft', { ...none, canAssignService: true })).toBe(true)
    expect(mayOpenEvent('draft', { ...none, canPublish: true })).toBe(true)
  })
})

describe('maySeeSchedule', () => {
  const none = { canEdit: false, canPublish: false, canAssign: false, canAssignService: false }
  const programme = (status: string) => ({ kind: 'programme', status })
  const duties = (status: string) => ({ kind: 'duty', status })

  it('shows a published schedule to every reader of the programmes', () => {
    expect(maySeeSchedule(programme('published'), none)).toBe(true)
    expect(maySeeSchedule(duties('published'), none)).toBe(true)
  })

  it('hides a draft schedule from a reader who may act on none of it (D45)', () => {
    expect(maySeeSchedule(programme('draft'), none)).toBe(false)
    expect(maySeeSchedule(duties('draft'), none)).toBe(false)
  })

  it('shows a draft schedule to whoever fills that kind, never the other kind', () => {
    expect(maySeeSchedule(programme('draft'), { ...none, canAssign: true })).toBe(true)
    expect(maySeeSchedule(duties('draft'), { ...none, canAssign: true })).toBe(false)
    expect(maySeeSchedule(duties('draft'), { ...none, canAssignService: true })).toBe(true)
    expect(maySeeSchedule(programme('draft'), { ...none, canAssignService: true })).toBe(false)
  })

  it('shows every draft schedule to whoever may publish the event', () => {
    expect(maySeeSchedule(programme('draft'), { ...none, canPublish: true })).toBe(true)
    expect(maySeeSchedule(duties('draft'), { ...none, canPublish: true })).toBe(true)
  })

  // The kind's responsible changes the event, not its schedules (D45, D54): their drafts stay their preparers'.
  it('shows no draft schedule for changing the event alone', () => {
    expect(maySeeSchedule(programme('draft'), { ...none, canEdit: true })).toBe(false)
    expect(maySeeSchedule(duties('draft'), { ...none, canEdit: true })).toBe(false)
  })
})

describe('schedulePublishAction', () => {
  it('offers « Publier » only on a publishable draft, « Repasser en brouillon » on a published one the reader may withdraw', () => {
    expect(schedulePublishAction({ status: 'draft', mayPublish: true, publishable: true })).toBe('publish')
    // May publish, but publishing would refuse it (a programme still to give).
    expect(schedulePublishAction({ status: 'draft', mayPublish: true, publishable: false })).toBeNull()
    expect(schedulePublishAction({ status: 'published', mayPublish: true, publishable: false })).toBe('unpublish')
    expect(schedulePublishAction({ status: 'published', mayPublish: false, publishable: false })).toBeNull()
  })
})
