import type { PdfPageLayout } from '~/shared/utils/pdf-layout'
import type { ListSpeakerFields, SpeakerCongregationContacts } from './speaker-list.type'
import { readContactBlock } from './speaker-list-contacts'
import { arrangeSpeakerListLines } from './speaker-list-layout'
import {
  hasDetails,
  isHeader,
  isPageNumber,
  isPersonName,
  joinCutEmails,
  joinSpacedLetters,
  type LineParts,
  partsOf,
} from './speaker-list-line'

// Reads the text of a received list — the lines a PDF's text layer gives, a table or a plain list alike — into
// speakers and the two contacts at its head or foot. Best effort: whatever it gets wrong, the update screen shows next
// to the PDF for correction. Pure, so it is tested on the shapes lists actually take.

export interface ParsedSpeakerList {
  contacts: Partial<SpeakerCongregationContacts>
  speakers: ListSpeakerFields[]
}

interface ReadState {
  speakers: ListSpeakerFields[]
  /** A name alone on its line, waiting for the details on the next one (a list rather than a table). */
  pendingName: string | null
  /** The row the previous line made: a line with details and no name is the rest of its wrapped cells. */
  previous: ListSpeakerFields | null
}

function emptyRow(name: string): ListSpeakerFields {
  return { name, phone: '', phone2: '', email: '', email2: '', talks: [] }
}

/** Adds what a line gives to a row: two phones and two e-mails at most, talks each once. */
function absorb(row: ListSpeakerFields, parts: LineParts) {
  for (const phone of parts.phones) {
    if (row.phone === '') row.phone = phone
    else if (row.phone2 === '') row.phone2 = phone
  }
  for (const email of parts.emails) {
    if (row.email === '') row.email = email
    else if (row.email2 === '') row.email2 = email
  }
  row.talks = [...new Set([...row.talks, ...parts.talks])]
}

function startRow(state: ReadState, name: string, parts: LineParts) {
  const row = emptyRow(name)
  absorb(row, parts)
  state.speakers.push(row)
  state.previous = row
  state.pendingName = null
}

/**
 * One line of the list. Only a person's name starts a speaker: a letterhead, an address, a title or a note never
 * does. A note's details (a second phone written beside it) go to the speaker above.
 */
function readSpeakerLine(state: ReadState, parts: LineParts) {
  const details = hasDetails(parts)
  const person = parts.name !== '' && isPersonName(parts.name)
  if (person && details) startRow(state, parts.name, parts)
  else if (person) {
    state.pendingName = parts.name
    state.previous = null
  } else if (details && parts.name === '' && state.pendingName != null) startRow(state, state.pendingName, parts)
  else if (details && state.previous != null) absorb(state.previous, parts)
}

export function parseSpeakerList(input: string[]): ParsedSpeakerList {
  const lines = joinCutEmails(input.map(line => joinSpacedLetters(line).trim()))
  const contacts: Partial<SpeakerCongregationContacts> = {}
  const consumed = new Set<number>()
  const state: ReadState = { speakers: [], pendingName: null, previous: null }

  lines.forEach((line, index) => {
    if (consumed.has(index) || line === '' || isPageNumber(line)) return
    const parts = partsOf(line)
    if (isHeader(line, parts) || readContactBlock(lines, index, consumed, contacts)) {
      state.pendingName = null
      state.previous = null
      return
    }
    readSpeakerLine(state, parts)
  })
  return { contacts, speakers: state.speakers }
}

/** A received list read from its pages, its text put in reading order from the layout first. */
export function readSpeakerList(pages: PdfPageLayout[]): ParsedSpeakerList {
  return parseSpeakerList(arrangeSpeakerListLines(pages))
}
