import { describe, expect, it } from 'vitest'
import { PartPresetKey } from './part-preset.type'
import { externalPersonId, fingerprintOf, isExternalPerson, proposalViewOf } from './workbook-planning-view'
import type { WorkbookProposal } from './workbook-proposal.type'

// Invented names only. The view is what « Modifier le planning » draws: changes per item, added and unplaced parts.

const week = { start: '2031-09-08', reading: 'LIVRE IMAGINAIRE 1-2', issue: '2031-09' }

const facts = new Map([
  [10, { id: 10, name: 'Discours', durationMin: 5, topic: '', typeName: 'Discours', roomCount: 1 }],
  [11, { id: 11, name: 'Lecture', durationMin: null, topic: '', typeName: null, roomCount: 2 }],
  [12, { id: 12, name: 'Autre', durationMin: 4, topic: 'Ancien', typeName: 'Autre', roomCount: 1 }],
])

const typeName = (type: { presetKey: PartPresetKey | null; presetId: number | null }) =>
  type.presetKey != null ? `system:${type.presetKey}` : `custom:${type.presetId}`
const nameOf = (person: { memberId: number }) =>
  isExternalPerson(person) ? 'Orateur imaginaire' : `Personne ${person.memberId}`

function view(proposal: WorkbookProposal, published = false) {
  return proposalViewOf({ week, published, proposal, facts, typeName, nameOf })
}

const summary = { fill: 0, retype: 0, add: 0, remove: 0, unplaced: 0 }

describe('proposalViewOf', () => {
  it('names each item change with its people, and the type a retype moves it to', () => {
    const proposal: WorkbookProposal = {
      changes: [
        { kind: 'fill', itemId: 10, topic: 'Sujet imaginaire', durationMin: 7 },
        {
          kind: 'retype',
          itemId: 11,
          from: { presetKey: null, presetId: null },
          to: { presetKey: PartPresetKey.BibleReading, presetId: null },
          people: [{ memberId: 3, roomName: null }],
        },
        { kind: 'fill', itemId: 11, topic: 'Lecture imaginaire', durationMin: 4 },
        { kind: 'remove', itemId: 12, people: [{ memberId: 4, roomName: null }], needsDecision: true },
      ],
      unplaced: [],
      noTypedParts: false,
      summary,
    }
    const result = view(proposal, true)
    expect(result.items[10]).toEqual({
      change: 'fill',
      topic: 'Sujet imaginaire',
      durationMin: 7,
      previousDurationMin: 5,
    })
    // The fill of a retyped item is carried by its retype, one entry per item.
    expect(result.items[11]).toEqual({
      change: 'retype',
      topic: 'Lecture imaginaire',
      durationMin: 4,
      previousDurationMin: null,
      fromTypeName: null,
      toTypeName: 'system:bible-reading',
      people: ['Personne 3'],
      told: ['Personne 3'],
    })
    expect(result.items[12]).toEqual({
      change: 'remove',
      people: ['Personne 4'],
      needsDecision: true,
      told: ['Personne 4'],
    })
    expect(result.notified).toEqual(['Personne 3', 'Personne 4'])
    expect(result.published).toBe(true)
  })

  it('tells nobody on a draft, and never counts an external speaker as told', () => {
    const proposal: WorkbookProposal = {
      changes: [
        {
          kind: 'remove',
          itemId: 12,
          people: [{ memberId: externalPersonId(7), roomName: null }],
          needsDecision: true,
        },
      ],
      unplaced: [],
      noTypedParts: false,
      summary,
    }
    expect(view(proposal, false).notified).toEqual([])
    expect(view(proposal, true).notified).toEqual([])
    expect(view(proposal, false).items[12]).toMatchObject({ change: 'remove', people: ['Orateur imaginaire'] })
  })

  it('keys an added part by its change index and names the part it copies, following chained adds', () => {
    const proposal: WorkbookProposal = {
      changes: [
        {
          kind: 'add',
          after: { itemId: 10 },
          name: '2e partie',
          type: { presetKey: null, presetId: 5 },
          topic: 'A',
          durationMin: 3,
        },
        {
          kind: 'add',
          after: { addIndex: 0 },
          name: '3e partie',
          type: { presetKey: PartPresetKey.SchoolTalk, presetId: null },
          topic: 'B',
          durationMin: 4,
        },
      ],
      unplaced: [],
      noTypedParts: false,
      summary: { ...summary, add: 2 },
    }
    expect(view(proposal).added).toEqual([
      {
        key: 'add-0',
        afterItemId: 10,
        name: '2e partie',
        typeName: 'custom:5',
        topic: 'A',
        durationMin: 3,
        copiedFromName: 'Discours',
        roomCount: 1,
      },
      {
        key: 'add-1',
        afterItemId: null,
        name: '3e partie',
        typeName: 'system:school-talk',
        topic: 'B',
        durationMin: 4,
        copiedFromName: 'Discours',
        roomCount: 1,
      },
    ])
  })

  it('keys unplaced parts by their number and lists the candidates', () => {
    const proposal: WorkbookProposal = {
      changes: [],
      unplaced: [
        {
          part: { number: 4, section: 'living', title: 'Titre imaginaire', minutes: 15, kind: 'talk' },
          candidates: [{ itemId: 11, name: 'Lecture' }],
        },
      ],
      noTypedParts: false,
      summary: { ...summary, unplaced: 1 },
    }
    expect(view(proposal).unplaced).toEqual([
      {
        key: 'part-4',
        number: 4,
        title: 'Titre imaginaire',
        minutes: 15,
        candidates: [{ itemId: 11, name: 'Lecture' }],
      },
    ])
  })

  it('fingerprints every change the page shows, not only the removals', () => {
    const base: WorkbookProposal = {
      changes: [
        { kind: 'remove', itemId: 12, people: [{ memberId: 4, roomName: null }], needsDecision: true },
        { kind: 'fill', itemId: 13, topic: 'Topic', durationMin: 5 },
      ],
      unplaced: [],
      noTypedParts: false,
      summary,
    }
    const fingerprint = fingerprintOf(base, '2031-09')
    expect(fingerprint).toEqual(fingerprintOf(base, '2031-09'))
    // A new topic, a new length, a new person, another issue: each one is a different proposal.
    const retopic = { ...base, changes: [base.changes[0], { ...base.changes[1], topic: 'Other' }] } as WorkbookProposal
    const relength = { ...base, changes: [base.changes[0], { ...base.changes[1], durationMin: 7 }] } as WorkbookProposal
    const repeople = {
      ...base,
      changes: [{ ...base.changes[0], people: [{ memberId: 5, roomName: null }] }, base.changes[1]],
    } as WorkbookProposal
    expect(fingerprintOf(retopic, '2031-09')).not.toEqual(fingerprint)
    expect(fingerprintOf(relength, '2031-09')).not.toEqual(fingerprint)
    expect(fingerprintOf(repeople, '2031-09')).not.toEqual(fingerprint)
    expect(fingerprintOf(base, '2031-10')).not.toEqual(fingerprint)
  })

  it('never puts a display name in the fingerprint', () => {
    const proposal: WorkbookProposal = {
      changes: [
        { kind: 'remove', itemId: 12, people: [{ memberId: 4, roomName: 'Salle Imaginaire' }], needsDecision: true },
      ],
      unplaced: [],
      noTypedParts: false,
      summary,
    }
    expect(fingerprintOf(proposal, '2031-09')).not.toContain('Salle Imaginaire')
  })
})
