import { stripDiacritics } from '~/shared/utils/strip-diacritics'

// The pieces of one line of a received speakers list: its cells, e-mails, phones, talk numbers and the name before
// them. Pure; speaker-list-parse.ts puts the lines together.

export const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
export const PHONE = /(?:\+\d{2,3}[\s.-]?(?:\(0\))?\s?[1-9]|0[1-9])(?:[\s.-]?\d{2}){4}/g
const TALK = /\b\d{1,3}\b/g
/** The gap layoutLines leaves between two distant boxes: a table's or a letterhead's columns. */
const CELL_GAP = /\s{3,}/
const SPACED_LETTERS = /(?<!\p{L})(?:\p{L} ){2,}\p{L}(?!\p{L})/gu
const SPACE = / /g
const CUT_EMAIL = /[\w.+-]+@(?=\s|$)/
const DOMAIN_FIRST = /^([\w-]+(?:\.[\w-]+)+)\s*/
const PAGE_NUMBER = /^\d{1,3}\s*\/\s*\d{1,3}$/
/** « sfg 4:10 », a scripture reference; « AB-07 », a code: no talk in them. */
const REFERENCE = /\d+\s*:\s*\d+/g
/** A phone missing a digit (« 7.11.22.33.02 », its 0 drawn rather than written): no talk in it either. */
const PHONE_FRAGMENT = /\b\d{1,2}(?:\.\d{2}){3,4}\b/g
const CODE = /\p{L}[\p{L}\d]*-\d+|\d+\p{L}+/gu
/** A number followed by a word (« 10 novembre », « 3 frères », « 14, rue », « 12-14 Avenue ») counts nothing, unless
 * the word is a label or stands in another cell, three spaces away (« Discours : 115   Discours : 3, 18 »). */
const NUMBER_BEFORE_WORD =
  /\d{1,3}(?:\s*[-–]\s*\d{1,3})*(?=,?[ \u00a0](?!(?:discours|t[ée]l[ée]phone|t[ée]l|tel|portable|mobile|e-?mail|mail|courriel|messagerie|talks?)\b)\p{L})/giu
const DIGIT_OR_MARK = /[\d|]/
const LETTER = /\p{L}/u
const LABEL =
  /\b(?:t[ée]l(?:[ée]phone)?|tel|portable|mobile|e-?mail|courriel|discours|plans?)\b\.?|\bn[°o]s?(?![\p{L}\d])\.?/giu
const COURTESY = /^(?:fr[èe]re|fr\.)\s+/i
const EDGE_PUNCTUATION = /^[\s:·•—–\-,;/()]+|[\s:·•—–\-,;/()]+$/g
const SPACES = /\s+/g
const HEADER_WORD =
  /\b(?:nom|name|t[ée]l[ée]phone|phone|e-?mail|courriel|messagerie|mail|discours|talks|plans?|orateurs?|num[ée]ros?|fr[èe]re|brother)\b/gi
const NAME_CHARACTERS = /^[\p{L}\p{M}'’. -]+$/u
const UPPER_START = /^\p{Lu}/u
const PARTICLE = /^(?:de|du|des|la|le|van|von|der|den|da|das|do|dos|di|del|della|e|y|ben|bin|[dl]['’]\p{Lu}.*)$/u
/** Words no person's name holds, compared without case or accents: places, roles, letter phrases. */
const NOT_A_NAME = new Set(
  `assemblee congregation salle royaume temoins jehovah lieu dit liste objet mise jour coordinateur coordinatrice
  responsable prepose programme programmation discours college anciens orateur orateurs frere freres chers cher merci
  veuillez rue avenue av bd boulevard chemin route allee impasse place quai telephone mail email portable mobile page
  nos notre votre vos locale salutations amities bien recevez dans avec pour afin aussi heureux our speakers speaker
  list coordinator brother brothers public publics talk talks`.split(/\s+/),
)

export interface LineParts {
  name: string
  phones: string[]
  emails: string[]
  talks: number[]
}

const fold = (word: string) => stripDiacritics(word).toLowerCase()

/** A label written letter by letter (« D I S C O U R S ») read as the word it spells. */
export function joinSpacedLetters(line: string): string {
  return line.replace(SPACED_LETTERS, run => run.replace(SPACE, ''))
}

/** An address cut after its « @ », its domain starting the next line, put back together. */
export function joinCutEmails(lines: string[]): string[] {
  const joined = [...lines]
  for (let index = 0; index < joined.length - 1; index += 1) {
    const cut = (joined[index] ?? '').match(CUT_EMAIL)
    const domain = (joined[index + 1] ?? '').trim().match(DOMAIN_FIRST)
    if (cut?.index == null || !domain?.[1]) continue
    const end = cut.index + cut[0].length
    joined[index] = `${joined[index]?.slice(0, end)}${domain[1]}${joined[index]?.slice(end)}`
    joined[index + 1] = (joined[index + 1] ?? '').trim().slice(domain[0].length)
  }
  return joined
}

export function cellsOf(line: string): string[] {
  return line
    .trim()
    .split(CELL_GAP)
    .filter(cell => cell !== '')
}

export const isPageNumber = (line: string) => PAGE_NUMBER.test(line.trim())

export function cleanName(text: string): string {
  return text.replace(LABEL, ' ').replace(EDGE_PUNCTUATION, '').replace(SPACES, ' ').replace(COURTESY, '').trim()
}

/** Two to six words, each capitalised but for particles, none of them a place, a role or a letter phrase. */
export function isPersonName(name: string): boolean {
  const words = name.split(' ')
  if (words.length < 2 || words.length > 6 || !NAME_CHARACTERS.test(name)) return false
  return words.every(word => (UPPER_START.test(word) || PARTICLE.test(word)) && !NOT_A_NAME.has(fold(word)))
}

function talksOf(rest: string): number[] {
  const counted = rest
    .replace(PHONE_FRAGMENT, ' ')
    .replace(REFERENCE, ' ')
    .replace(CODE, ' ')
    .replace(NUMBER_BEFORE_WORD, ' ')
  return (counted.match(TALK) ?? []).map(Number).filter(talk => talk > 0)
}

export function partsOf(line: string): LineParts {
  const emails = line.match(EMAIL) ?? []
  const withoutEmails = line.replace(EMAIL, ' | ')
  const phones = (withoutEmails.match(PHONE) ?? []).map(phone => phone.trim())
  const rest = withoutEmails.replace(PHONE, ' | ')
  const lead = cleanName(rest.split(DIGIT_OR_MARK)[0] ?? '')
  return { name: LETTER.test(lead) && lead.length > 1 ? lead : '', phones, emails, talks: talksOf(rest) }
}

export const hasDetails = (parts: LineParts) =>
  parts.phones.length > 0 || parts.emails.length > 0 || parts.talks.length > 0

/** A table's head: two of its words and nothing else a speaker would give. */
export function isHeader(line: string, parts: LineParts): boolean {
  return !hasDetails(parts) && (line.match(HEADER_WORD) ?? []).length >= 2
}
