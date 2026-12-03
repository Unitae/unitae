import { describe, expect, it } from 'vitest'
import { computeNotifyTargets } from './release-notifications.server'

describe('computeNotifyTargets', () => {
  it('names each part speaker and reader, then each service assignee, in that order', () => {
    const targets = computeNotifyTargets(
      [
        { id: 1, name: 'Discours', hasConflict: false, assigneeId: 10, assistantId: null },
        { id: 2, name: 'Lecture', hasConflict: false, assigneeId: 11, assistantId: 12 },
      ],
      [{ id: 7, name: 'Sono', hasConflict: false, assigneeId: 13, assigneeGroup: null }],
    )

    expect(targets).toEqual([
      { entityType: 'Item', entityId: 1, assignmentName: 'Discours', memberId: 10, role: 'speaker' },
      { entityType: 'Item', entityId: 2, assignmentName: 'Lecture', memberId: 11, role: 'speaker' },
      { entityType: 'Item', entityId: 2, assignmentName: 'Lecture', memberId: 12, role: 'reader' },
      { entityType: 'Item', entityId: 7, assignmentName: 'Sono', memberId: 13, role: 'servant' },
    ])
  })

  it('leaves out parts and services nobody holds', () => {
    expect(
      computeNotifyTargets(
        [{ id: 1, name: 'Cantique', hasConflict: false, assigneeId: null, assistantId: null }],
        [{ id: 7, name: 'Accueil', hasConflict: false, assigneeId: null, assigneeGroup: null }],
      ),
    ).toEqual([])
  })
})

// A duty a group holds is told to its overseer and its assistant (D24).
describe('computeNotifyTargets — groups', () => {
  const duty = { id: 7, name: 'Nettoyage', hasConflict: false, assigneeId: null }

  it('names the group’s overseer, then its assistant, with the group', () => {
    const assigneeGroup = { name: 'Nord', responsibleId: 20, deputyId: 21 }
    expect(computeNotifyTargets([], [{ ...duty, assigneeGroup }])).toEqual([
      { entityType: 'Item', entityId: 7, assignmentName: 'Nettoyage', memberId: 20, role: 'servant', group: 'Nord' },
      { entityType: 'Item', entityId: 7, assignmentName: 'Nettoyage', memberId: 21, role: 'servant', group: 'Nord' },
    ])
  })

  it('names the overseer alone in a group without an assistant', () => {
    const assigneeGroup = { name: 'Nord', responsibleId: 20, deputyId: null }
    expect(computeNotifyTargets([], [{ ...duty, assigneeGroup }]).map(target => target.memberId)).toEqual([20])
  })
})

// A part held in several rooms is told with its room (R4, decided 2026-11-28): « Lecture — Salle B ».
describe('computeNotifyTargets — rooms', () => {
  it('carries the room of a line read from a part held in several, for its speaker and its reader', () => {
    const inRoom = { name: 'Salle B', isMain: false }
    const targets = computeNotifyTargets(
      [{ id: 4, name: 'Lecture', hasConflict: false, assigneeId: 8, assistantId: 9, inRoom }],
      [],
    )
    expect(targets.map(target => [target.role, target.assignmentName, target.room])).toEqual([
      ['speaker', 'Lecture', inRoom],
      ['reader', 'Lecture', inRoom],
    ])
  })
})
