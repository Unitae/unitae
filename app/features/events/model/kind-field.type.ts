import { sanitizeText } from '~/shared/utils/sanitize-text'

// An event kind's questions (spec D15, D59, D60): what each kind may ask of its events, and how an answer is read.
// The checks here are the setters' and the restore's alike.

export const KIND_FIELD_TYPES = ['text', 'longText', 'choice', 'link', 'date', 'person'] as const
export type KindFieldType = (typeof KIND_FIELD_TYPES)[number]

export function isKindFieldType(value: unknown): value is KindFieldType {
  return typeof value === 'string' && (KIND_FIELD_TYPES as readonly string[]).includes(value)
}

/** The longest answer a short or long text, a choice or a link may hold; a choice's option is as long at most. */
export const FIELD_VALUE_MAX = { text: 500, longText: 5000, choice: 200, link: 2000 } as const

/** The longest name a question may have. */
export const FIELD_NAME_MAX = 100

export interface KindField {
  id: number
  name: string
  type: KindFieldType
  options: string[]
  showOnDocuments: boolean
}

export interface EventFieldValue {
  fieldId: number
  value: string
  memberId: number | null
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const WEB_LINK = /^https?:\/\/\S+$/i

/** A real local day `YYYY-MM-DD`: never 30 February. */
export function isLocalDay(value: string): boolean {
  const match = DAY.exec(value)
  if (match == null) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** A web address a reader may open: http or https only, never another scheme. */
export function isWebLink(value: string): boolean {
  return WEB_LINK.test(value)
}

const SPACES = /\s+/g

/** A one-line text as stored: invisible characters dropped, every run of spaces (a no-break one too) made one. */
export function normalisedLine(value: string): string {
  return sanitizeText(value).replace(SPACES, ' ').trim()
}

/**
 * A choice's options as the kind keeps them: normalised as an answer is, without blanks or repeats, in their order. One
 * longer than a choice answer may be is the setters' to refuse (isOptionTooLong), never cut.
 */
export function cleanOptions(options: readonly string[]): string[] {
  return [...new Set(options.map(normalisedLine).filter(option => option.length > 0))]
}

/** Whether a cleaned option is longer than a choice answer may hold. */
export function isOptionTooLong(option: string): boolean {
  return option.length > FIELD_VALUE_MAX.choice
}

/** Why an answer does not fit its question. */
export type AnswerRefusal = 'long' | 'link' | 'choice' | 'date' | 'person' | 'field'

/**
 * A text answer (every sort but a person) as stored, `null` to clear a blank one, or why it does not fit: too long, a
 * link not http(s), an option the question no longer has, or no real day.
 */
export function checkTextAnswer(
  type: Exclude<KindFieldType, 'person'>,
  options: readonly string[],
  raw: string,
): { ok: true; value: string | null } | { ok: false; reason: AnswerRefusal } {
  const value = type === 'longText' ? sanitizeText(raw).trim() : normalisedLine(raw)
  if (value.length === 0) return { ok: true, value: null }
  if (type === 'date') return isLocalDay(value) ? { ok: true, value } : { ok: false, reason: 'date' }
  if (value.length > FIELD_VALUE_MAX[type]) return { ok: false, reason: 'long' }
  if (type === 'choice' && !options.includes(value)) return { ok: false, reason: 'choice' }
  if (type === 'link' && !isWebLink(value)) return { ok: false, reason: 'link' }
  return { ok: true, value }
}
