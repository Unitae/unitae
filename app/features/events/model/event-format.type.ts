// How a meeting takes place: on site, hybrid or by video. A property of an event (and of its repetition, which copies it
// onto each event the job makes). Its stored values are the Prisma enum's members; null means not set.

export const EVENT_FORMATS = ['OnSite', 'Hybrid', 'Remote'] as const

export type EventFormatValue = (typeof EVENT_FORMATS)[number]

export function isEventFormat(value: unknown): value is EventFormatValue {
  return typeof value === 'string' && (EVENT_FORMATS as readonly string[]).includes(value)
}

/**
 * The format a form sent. Null for « Non précisé » (the form's blank choice) or for a value no format has, which a
 * form cannot send; undefined when the form did not send the field at all, which leaves the stored format as it is.
 */
export function readEventFormat(raw: unknown): EventFormatValue | null | undefined {
  if (raw == null) return undefined
  return isEventFormat(raw) ? raw : null
}
