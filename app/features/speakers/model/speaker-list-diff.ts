import { normalizeSpeakerName } from './speaker-congregation-name'
import type { ListSpeakerFields, SpeakerListChange } from './speaker-list.type'

// Compares a received list with the speakers we have for that congregation: who is new, who changed (and from what),
// who is absent and proposed for retirement, who comes back, and who we know under another congregation. The screen
// shows these rows next to the PDF; listChanges turns them, as corrected, into what to save.

export interface CurrentListSpeaker extends ListSpeakerFields {
  id: number
  retired: boolean
}

export interface ElsewhereSpeaker extends CurrentListSpeaker {
  congregationName: string
}

export type ListRowStatus = 'unchanged' | 'changed' | 'new' | 'returning' | 'retired' | 'elsewhere' | 'similar'

export interface ListRow {
  /** Stable across edits: the received name, or `retired-<id>`. */
  key: string
  status: ListRowStatus
  speakerId: number | null
  /** What will be saved; editable. */
  fields: ListSpeakerFields
  /** What we have today, for a speaker we know. */
  before: ListSpeakerFields | null
  changed: (keyof ListSpeakerFields)[]
  /** For `elsewhere`: the speaker we know under another congregation. */
  elsewhere?: { speakerId: number; congregationName: string }
  /** For `retired`: unset until the person answers; true keeps the speaker on the list, false removes them. */
  keep?: boolean
  /** For `similar`: our speaker absent from the list who shares a phone or an e-mail with this new name. */
  similar?: { speakerId: number; name: string; listedAs: string }
  /** For `retired`: the `similar` row asking whether this speaker is that new name; asked about only once it is not. */
  pairedWith?: string
}

const NON_DIGITS = /\D/g
const FRENCH_PREFIX = /^33/

const phoneKey = (phone: string) => phone.replace(NON_DIGITS, '').replace(FRENCH_PREFIX, '0')
const emailKey = (email: string) => email.trim().toLowerCase()
const talksKey = (talks: number[]) => [...new Set(talks)].sort((a, b) => a - b).join(',')

const COMPARED: { field: keyof ListSpeakerFields; key: (fields: ListSpeakerFields) => string }[] = [
  { field: 'phone', key: f => phoneKey(f.phone) },
  { field: 'phone2', key: f => phoneKey(f.phone2) },
  { field: 'email', key: f => emailKey(f.email) },
  { field: 'email2', key: f => emailKey(f.email2) },
  { field: 'talks', key: f => talksKey(f.talks) },
]

/** The fields that differ, punctuation of phones, case of e-mails and order of talks aside. */
export function changedFields(fields: ListSpeakerFields, before: ListSpeakerFields): (keyof ListSpeakerFields)[] {
  const changed = COMPARED.filter(({ key }) => key(fields) !== key(before)).map(({ field }) => field)
  return fields.name.trim() !== before.name.trim() ? ['name', ...changed] : changed
}

function stored(speaker: CurrentListSpeaker): ListSpeakerFields {
  const { name, phone, phone2, email, email2, talks } = speaker
  return { name, phone, phone2, email, email2, talks }
}

/** A name's words in any order: « LEROY Paul » and « Paul LEROY » are one speaker. */
function nameKey(name: string): string {
  return normalizeSpeakerName(name).split(' ').filter(Boolean).sort().join(' ')
}

const MIN_PHONE_DIGITS = 9

/** The phones and e-mails a speaker can be recognised by. */
function contactKeys(fields: ListSpeakerFields): string[] {
  const phones = [fields.phone, fields.phone2].map(phoneKey).filter(key => key.length >= MIN_PHONE_DIGITS)
  const emails = [fields.email, fields.email2].map(emailKey).filter(key => key !== '')
  return [...phones.map(key => `phone:${key}`), ...emails.map(key => `email:${key}`)]
}

/**
 * Our only speaker absent from the list who shares a phone or an e-mail with a new name, when nobody else holds it on
 * either side: a family's shared phone proves nothing.
 */
function similarSpeaker(
  fields: ListSpeakerFields,
  unmatched: CurrentListSpeaker[],
  holders: { ours: Map<string, number>; received: Map<string, number> },
): CurrentListSpeaker | null {
  const keys = contactKeys(fields).filter(key => holders.ours.get(key) === 1 && holders.received.get(key) === 1)
  const candidates = unmatched.filter(speaker => contactKeys(speaker).some(key => keys.includes(key)))
  return candidates.length === 1 ? (candidates[0] ?? null) : null
}

function knownRow(key: string, fields: ListSpeakerFields, known: CurrentListSpeaker): ListRow {
  // The list's spelling of the name is not a change: ours stays unless the person edits it.
  const values = { ...fields, name: known.name }
  const before = stored(known)
  const changed = changedFields(values, before)
  const status = known.retired ? 'returning' : changed.length > 0 ? 'changed' : 'unchanged'
  return { key, status, speakerId: known.id, fields: values, before, changed }
}

function countHolders(speakers: ListSpeakerFields[]): Map<string, number> {
  const holders = new Map<string, number>()
  for (const speaker of speakers)
    for (const key of new Set(contactKeys(speaker))) holders.set(key, (holders.get(key) ?? 0) + 1)
  return holders
}

export function diffSpeakerList({
  current,
  elsewhere,
  received,
}: {
  current: CurrentListSpeaker[]
  elsewhere: ElsewhereSpeaker[]
  received: ListSpeakerFields[]
}): ListRow[] {
  const here = new Map(current.map(speaker => [nameKey(speaker.name), speaker]))
  const away = new Map(elsewhere.map(speaker => [nameKey(speaker.name), speaker]))
  const matched = new Set<number>()
  const keys = new Set<string>()
  const rows: ListRow[] = []

  for (const fields of received) {
    let key = fields.name
    while (keys.has(key)) key = `${key}′`
    keys.add(key)
    const known = here.get(nameKey(fields.name))
    if (known && !matched.has(known.id)) {
      matched.add(known.id)
      rows.push(knownRow(key, fields, known))
      continue
    }
    const other = away.get(nameKey(fields.name))
    rows.push({
      key,
      status: other ? 'elsewhere' : 'new',
      speakerId: null,
      fields,
      before: null,
      changed: [],
      ...(other ? { elsewhere: { speakerId: other.id, congregationName: other.congregationName } } : {}),
    })
  }

  // A new name that shares a contact with one of our speakers absent from the list asks whether it is him.
  const holders = { ours: countHolders(current), received: countHolders(received) }
  const paired = new Map<number, string>()
  for (const row of rows) {
    if (row.status !== 'new') continue
    const unmatched = current.filter(speaker => !matched.has(speaker.id) && !paired.has(speaker.id))
    const candidate = similarSpeaker(row.fields, unmatched, holders)
    if (candidate == null) continue
    paired.set(candidate.id, row.key)
    row.status = 'similar'
    row.similar = { speakerId: candidate.id, name: candidate.name, listedAs: row.fields.name }
    row.before = stored(candidate)
  }

  for (const speaker of current) {
    if (matched.has(speaker.id) || speaker.retired) continue
    const pairedWith = paired.get(speaker.id)
    rows.push({
      key: `retired-${speaker.id}`,
      status: 'retired',
      speakerId: speaker.id,
      fields: stored(speaker),
      before: stored(speaker),
      changed: [],
      ...(pairedWith ? { pairedWith } : {}),
    })
  }
  return rows
}

export type ListAnswer = 'move' | 'new' | 'same'

/**
 * The rows once a question is answered: a new name answered the same brother as one of ours shows our spelling, as a
 * matched name does; answered another brother, the list's.
 */
export function applyAnswer(rows: ListRow[], key: string, answer: ListAnswer): ListRow[] {
  return rows.map(row =>
    row.key === key && row.status === 'similar' && row.similar
      ? { ...row, fields: { ...row.fields, name: answer === 'same' ? row.similar.name : row.similar.listedAs } }
      : row,
  )
}

/** The rows once one is deleted by hand: a missing speaker it held back is asked about again. */
export function withoutRow(rows: ListRow[], key: string): ListRow[] {
  return rows.flatMap(row => {
    if (row.key === key) return []
    return row.pairedWith === key ? [{ ...row, pairedWith: undefined }] : [row]
  })
}

/** A missing speaker to ask about: not while a new name may still turn out to be him. */
export function isAskedMissing(row: ListRow, answers: Record<string, ListAnswer>): boolean {
  return row.status === 'retired' && (row.pairedWith == null || answers[row.pairedWith] === 'new')
}

function questionChange(row: ListRow, answer: ListAnswer | undefined): SpeakerListChange | null {
  if (answer === 'new') return { kind: 'create', fields: row.fields }
  if (row.status === 'elsewhere' && row.elsewhere && answer === 'move')
    return { kind: 'move', speakerId: row.elsewhere.speakerId, fields: row.fields }
  if (row.status === 'similar' && row.similar && answer === 'same')
    return { kind: 'update', speakerId: row.similar.speakerId, fields: row.fields }
  return null
}

/**
 * What saving the rows does. `answers` says, per question row key, whether a name known elsewhere is the same brother
 * moving here (`move`), whether a new name sharing a contact is one of ours (`same`), or another brother (`new`); a row
 * not answered yet is left out. A speaker missing from the list is removed only once the person says so
 * (`keep: false`); kept, only their corrections save, if any.
 */
export function listChanges(rows: ListRow[], answers: Record<string, ListAnswer>): SpeakerListChange[] {
  const changes: SpeakerListChange[] = []
  for (const row of rows) {
    const corrected = row.before != null && changedFields(row.fields, row.before).length > 0
    if (row.status === 'new') changes.push({ kind: 'create', fields: row.fields })
    else if (row.status === 'elsewhere' || row.status === 'similar') {
      const change = questionChange(row, answers[row.key])
      if (change) changes.push(change)
    } else if (row.speakerId == null) continue
    else if (row.status === 'retired') {
      if (!isAskedMissing(row, answers)) continue
      if (row.keep === false) changes.push({ kind: 'retire', speakerId: row.speakerId })
      else if (row.keep === true && corrected)
        changes.push({ kind: 'update', speakerId: row.speakerId, fields: row.fields })
    } else if (row.status === 'returning' || corrected)
      changes.push({ kind: 'update', speakerId: row.speakerId, fields: row.fields })
  }
  // Retirements last, as the screen lists them.
  return [...changes.filter(c => c.kind !== 'retire'), ...changes.filter(c => c.kind === 'retire')]
}

/** The rows saving waits for: a question not answered yet, a missing speaker asked about and neither removed nor kept. */
export function unansweredRows(rows: ListRow[], answers: Record<string, ListAnswer>): number {
  return rows.filter(
    row =>
      ((row.status === 'elsewhere' || row.status === 'similar') && answers[row.key] == null) ||
      (isAskedMissing(row, answers) && row.keep == null),
  ).length
}
