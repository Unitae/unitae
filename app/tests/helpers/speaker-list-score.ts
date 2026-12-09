// Scores a read of a received speakers list against what the list really says, the way the person fixing it would
// count: a speaker is right only when every field is; a wrong name counts as a missed speaker plus a row to delete.
import { normalizeSpeakerName } from '~/features/events/model/speaker-congregation-name'
import type { ParsedSpeakerList } from '~/features/events/model/speaker-list-parse'

/** A speaker as the list prints them. Phones and e-mails in any order. */
export interface ExpectedSpeaker {
  name: string
  phones: string[]
  emails: string[]
  talks: number[]
}

/** A contact at the list's head: any of `phones` (or `emails`) is a right read; empty means the list gives none. */
export interface ExpectedContact {
  name: string
  phones: string[]
  emails: string[]
}

export interface ExpectedRead {
  speakers: ExpectedSpeaker[]
  contacts: { responsible?: ExpectedContact; coordinator?: ExpectedContact }
}

export interface ReadScore {
  /** Speakers on the list. */
  speakers: number
  /** Read with every field right. */
  right: number
  /** Found by name, with at least one field wrong. */
  partial: number
  /** Not found under their name. */
  missed: number
  /** Rows that are no speaker of the list: each one to delete. */
  fake: number
  /** Contacts the list gives. */
  contacts: number
  /** Contacts read right: name, and a phone and an e-mail the list gives for them. */
  contactsRight: number
  /** Contact slots filled where the list gives none. */
  contactsFake: number
}

const NON_DIGITS = /\D/g
const FRENCH_PREFIX = /^33/
const digits = (phone: string) => phone.replace(NON_DIGITS, '').replace(FRENCH_PREFIX, '0')
const sameSet = (a: string[], b: string[]) => {
  const left = [...new Set(a)].sort()
  const right = [...new Set(b)].sort()
  return left.length === right.length && left.every((value, index) => value === right[index])
}
const filled = (values: string[]) => values.filter(value => value.trim() !== '')

function speakerRight(read: ParsedSpeakerList['speakers'][number], expected: ExpectedSpeaker): boolean {
  return (
    sameSet(filled([read.phone, read.phone2]).map(digits), expected.phones.map(digits)) &&
    sameSet(
      filled([read.email, read.email2]).map(email => email.toLowerCase()),
      expected.emails.map(email => email.toLowerCase()),
    ) &&
    sameSet(read.talks.map(String), expected.talks.map(String))
  )
}

function contactRight(name: string, phone: string, email: string, expected: ExpectedContact): boolean {
  const phoneRight =
    expected.phones.length === 0 ? phone.trim() === '' : expected.phones.map(digits).includes(digits(phone))
  const emailRight =
    expected.emails.length === 0
      ? email.trim() === ''
      : expected.emails.map(each => each.toLowerCase()).includes(email.trim().toLowerCase())
  return normalizeSpeakerName(name) === normalizeSpeakerName(expected.name) && phoneRight && emailRight
}

function scoreSpeakers(read: ParsedSpeakerList, expected: ExpectedRead, score: ReadScore) {
  const unclaimed = [...read.speakers]
  for (const speaker of expected.speakers) {
    const index = unclaimed.findIndex(each => normalizeSpeakerName(each.name) === normalizeSpeakerName(speaker.name))
    if (index === -1) {
      score.missed += 1
      continue
    }
    const [found] = unclaimed.splice(index, 1)
    if (found && speakerRight(found, speaker)) score.right += 1
    else score.partial += 1
  }
  score.fake = unclaimed.length
}

function scoreContacts(read: ParsedSpeakerList, expected: ExpectedRead, score: ReadScore) {
  for (const role of ['responsible', 'coordinator'] as const) {
    const name = read.contacts[`${role}Name`] ?? ''
    const contact = expected.contacts[role]
    if (contact == null) {
      if (name.trim() !== '') score.contactsFake += 1
      continue
    }
    score.contacts += 1
    const phone = read.contacts[`${role}Phone`] ?? ''
    const email = read.contacts[`${role}Email`] ?? ''
    if (contactRight(name, phone, email, contact)) score.contactsRight += 1
  }
}

export function scoreSpeakerListRead(read: ParsedSpeakerList, expected: ExpectedRead): ReadScore {
  const score: ReadScore = {
    speakers: expected.speakers.length,
    right: 0,
    partial: 0,
    missed: 0,
    fake: 0,
    contacts: 0,
    contactsRight: 0,
    contactsFake: 0,
  }
  scoreSpeakers(read, expected, score)
  scoreContacts(read, expected, score)
  return score
}
