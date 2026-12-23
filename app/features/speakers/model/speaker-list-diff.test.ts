import { describe, expect, it } from 'vitest'
import {
  applyAnswer,
  type CurrentListSpeaker,
  diffSpeakerList,
  listChanges,
  unansweredRows,
  withoutRow,
} from './speaker-list-diff'

function current(id: number, name: string, extra: Partial<CurrentListSpeaker> = {}): CurrentListSpeaker {
  return { id, name, phone: '', phone2: '', email: '', email2: '', talks: [], retired: false, ...extra }
}

function fields(name: string, extra: Partial<{ phone: string; email: string; talks: number[] }> = {}) {
  return { name, phone: extra.phone ?? '', phone2: '', email: extra.email ?? '', email2: '', talks: extra.talks ?? [] }
}

const here = [
  current(1, 'Paul LEROY', { phone: '06 12 34 56 78', talks: [12, 54] }),
  current(2, 'Hugo BLANC', { phone: '06 98 11 23 40', talks: [3, 45] }),
  current(3, 'Jean-Marc FAURE', { email: 'jm.faure@exemple.fr' }),
  current(4, 'Thierry MASSON', { retired: true }),
]
const elsewhere = [{ ...current(9, 'Olivier LAMBERT'), congregationName: 'Pantin' }]

describe('diffSpeakerList', () => {
  const rows = diffSpeakerList({
    current: here,
    elsewhere,
    received: [
      fields('Paul LEROY', { phone: '06.12.34.56.78', talks: [12, 54, 194] }),
      fields('hugo blanc', { phone: '06 98 11 23 40', talks: [45, 3] }),
      fields('Thierry MASSON'),
      fields('Olivier LAMBERT'),
      fields('Arnaud PICARD', { phone: '06 27 73 50 14' }),
    ],
  })
  // By the received spelling, or our name for a speaker absent from the list.
  const byName = Object.fromEntries(rows.map(row => [row.status === 'retired' ? row.fields.name : row.key, row]))

  it('matches a speaker however his name is spelled, and ignores phone punctuation and talk order', () => {
    expect(byName['hugo blanc']).toMatchObject({ status: 'unchanged', speakerId: 2 })
  })

  it('marks what changed, with the value before', () => {
    expect(byName['Paul LEROY']).toMatchObject({ status: 'changed', speakerId: 1, changed: ['talks'] })
    expect(byName['Paul LEROY']?.before?.talks).toEqual([12, 54])
  })

  it('proposes to retire a speaker absent from the new list', () => {
    expect(byName['Jean-Marc FAURE']).toMatchObject({ status: 'retired', speakerId: 3 })
  })

  it('brings back a retired speaker who is on the new list', () => {
    expect(byName['Thierry MASSON']).toMatchObject({ status: 'returning', speakerId: 4 })
  })

  it('asks about a name known in another congregation', () => {
    expect(byName['Olivier LAMBERT']).toMatchObject({
      status: 'elsewhere',
      elsewhere: { speakerId: 9, congregationName: 'Pantin' },
    })
  })

  it('adds a speaker nobody knows', () => {
    expect(byName['Arnaud PICARD']).toMatchObject({ status: 'new', speakerId: null })
  })

  it('does not list a speaker already retired and still absent', () => {
    const onlyPaul = diffSpeakerList({ current: here, elsewhere: [], received: [fields('Paul LEROY')] })
    expect(onlyPaul.map(row => row.fields.name)).not.toContain('Thierry MASSON')
  })
})

describe('listChanges', () => {
  const rows = diffSpeakerList({
    current: here,
    elsewhere,
    received: [
      fields('Paul LEROY', { talks: [12, 54, 194] }),
      fields('Hugo BLANC', { phone: '06 98 11 23 40', talks: [3, 45] }),
      fields('Thierry MASSON'),
      fields('Olivier LAMBERT'),
      fields('Arnaud PICARD'),
    ],
  })

  it('turns the rows into what to save: nothing for the unchanged, a move or a creation as answered', () => {
    const moved = listChanges(rows, { 'Olivier LAMBERT': 'move' })
    expect(moved.map(change => [change.kind, 'speakerId' in change ? change.speakerId : null])).toEqual([
      ['update', 1],
      ['update', 4],
      ['move', 9],
      ['create', null],
    ])
    const separate = listChanges(rows, { 'Olivier LAMBERT': 'new' })
    expect(separate.filter(change => change.kind === 'create')).toHaveLength(2)
  })

  it('retires a speaker missing from the new list only once the person answers « Remove »', () => {
    const answer = (keep: boolean | undefined) =>
      listChanges(
        rows.map(row => (row.status === 'retired' ? { ...row, keep } : row)),
        { 'Olivier LAMBERT': 'move' },
      ).filter(change => change.kind === 'retire')

    expect(answer(undefined)).toEqual([])
    expect(answer(false)).toEqual([{ kind: 'retire', speakerId: 3 }])
    expect(answer(true)).toEqual([])
  })

  it('counts the rows still to answer: a missing speaker not removed or kept, a name known elsewhere', () => {
    expect(unansweredRows(rows, {})).toBe(2)
    expect(unansweredRows(rows, { 'Olivier LAMBERT': 'new' })).toBe(1)
    const removed = rows.map(row => (row.status === 'retired' ? { ...row, keep: false } : row))
    expect(unansweredRows(removed, { 'Olivier LAMBERT': 'new' })).toBe(0)
  })
})

describe('matching a speaker the list writes otherwise', () => {
  const known = [
    current(1, 'Paul LEROY', { phone: '06 11 22 33 01' }),
    current(3, 'Jean-Marc FAURE', { email: 'jm.faure@exemple.fr' }),
    current(5, 'Luc MOREL', { phone: '04 11 22 33 09' }),
    current(6, 'Henri MOREL', { phone: '04 11 22 33 09' }),
  ]
  const received = [
    fields('LEROY Paul', { phone: '06 11 22 33 01' }),
    fields('J.-M. FAURE', { email: 'JM.Faure@exemple.fr', talks: [12] }),
    fields('Marc MOREL', { phone: '04 11 22 33 09' }),
  ]
  const rows = diffSpeakerList({ current: known, elsewhere: [], received })
  const row = (key: string) => rows.find(each => each.key === key)

  it('matches a name written surname first, as the same speaker', () => {
    expect(row('LEROY Paul')).toMatchObject({ status: 'unchanged', speakerId: 1, fields: { name: 'Paul LEROY' } })
    expect(rows.some(each => each.status === 'retired' && each.speakerId === 1)).toBe(false)
  })

  it('asks whether a new name sharing a phone or an e-mail with a speaker absent from the list is the same brother', () => {
    expect(row('J.-M. FAURE')).toMatchObject({
      status: 'similar',
      speakerId: null,
      similar: { speakerId: 3, name: 'Jean-Marc FAURE' },
    })
    expect(row('retired-3')).toMatchObject({ status: 'retired', pairedWith: 'J.-M. FAURE' })
  })

  it('does not ask when the contact is shared by two speakers, a family phone', () => {
    expect(row('Marc MOREL')).toMatchObject({ status: 'new' })
  })

  it('updates the speaker answered the same, under our name, and asks about him no more', () => {
    const changes = listChanges(applyAnswer(rows, 'J.-M. FAURE', 'same'), { 'J.-M. FAURE': 'same' })
    expect(changes.find(change => change.kind === 'update')).toEqual({
      kind: 'update',
      speakerId: 3,
      fields: { name: 'Jean-Marc FAURE', phone: '', phone2: '', email: 'JM.Faure@exemple.fr', email2: '', talks: [12] },
    })
    expect(unansweredRows(rows, { 'J.-M. FAURE': 'same' })).toBe(2)
  })

  it('creates the speaker answered another brother, then asks about the one absent from the list', () => {
    expect(unansweredRows(rows, {})).toBe(3)
    const another = { 'J.-M. FAURE': 'new' } as const
    expect(listChanges(rows, another).filter(change => change.kind === 'create')).toHaveLength(2)
    expect(unansweredRows(rows, another)).toBe(3)
    const removed = rows.map(each => (each.key === 'retired-3' ? { ...each, keep: false } : each))
    expect(listChanges(removed, another)).toContainEqual({ kind: 'retire', speakerId: 3 })
  })

  it('shows the list’s spelling again when answered another brother', () => {
    const answered = applyAnswer(applyAnswer(rows, 'J.-M. FAURE', 'same'), 'J.-M. FAURE', 'new')
    expect(answered.find(each => each.key === 'J.-M. FAURE')?.fields.name).toBe('J.-M. FAURE')
  })

  it('asks about the missing speaker once the new name sharing his contact is deleted by hand', () => {
    expect(unansweredRows(withoutRow(rows, 'J.-M. FAURE'), {})).toBe(3)
    expect(withoutRow(rows, 'J.-M. FAURE').find(each => each.key === 'retired-3')?.pairedWith).toBeUndefined()
  })
})
