import { sanitizeText } from '~/shared/utils/sanitize-text'

// The day or days of a row of the « Liste d’évènements », as the locale writes a range: « samedi 12 – dimanche 13
// décembre 2026 », the month and year named once when the days share them. The event page keeps its own « → » ranges.

// Locale data may join a range with thin or no-break spaces: the list prints plain ones, as the rest of the document.
const SPACE_VARIANTS = /[   ]/g

/** The day of an event alone, or the run of days from `start` to `end`, in the congregation's zone. */
export function listDatesOf(start: Date, end: Date, timeZone: string, locale: string): string {
  const format = new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
  // French writes the first of the month as an ordinal: « 1er février ».
  const frenchOrdinal = locale.split('-')[0] === 'fr'
  const text = format
    .formatRangeToParts(start, end)
    .map(part => {
      if (part.type === 'literal') return part.value.replace(SPACE_VARIANTS, ' ')
      if (part.type === 'day' && part.value === '1' && frenchOrdinal) return '1er'
      return part.value
    })
    .join('')
  return sanitizeText(text)
}
