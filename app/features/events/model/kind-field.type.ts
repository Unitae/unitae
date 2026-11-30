// An event kind's questions (spec D15, D59, D60): what each kind may ask of its events, and how an answer is read.

export const KIND_FIELD_TYPES = ['text', 'longText', 'choice', 'link', 'date', 'person'] as const
export type KindFieldType = (typeof KIND_FIELD_TYPES)[number]

export function isKindFieldType(value: unknown): value is KindFieldType {
  return typeof value === 'string' && (KIND_FIELD_TYPES as readonly string[]).includes(value)
}

/** The longest answer a short or long text, a choice or a link may hold. */
export const FIELD_VALUE_MAX = { text: 500, longText: 5000, choice: 200, link: 2000 } as const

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

/** A choice's options as the kind keeps them: trimmed, without blanks or repeats, in their order. */
export function cleanOptions(options: readonly string[]): string[] {
  return [...new Set(options.map(option => option.trim()).filter(option => option.length > 0))]
}
