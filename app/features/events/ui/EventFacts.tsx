import { FactList } from '@unitae/ui'
import type { EventFormatValue } from '~/features/events/model/event-format.type'
import { isLocalDay, isWebLink } from '~/features/events/model/kind-field.type'
import { eventFormatLabel } from '~/features/events/ui/EventFormatField'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'

/** An answered question as the event's page shows it: a person by their name. */
export interface EventFact {
  name: string
  type: string
  value: string
}

/** A local day `YYYY-MM-DD` written out, in the reader's language; anything else as it is. */
function dayOf(value: string) {
  if (!isLocalDay(value)) return value
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat(getLocale(), { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day)),
  )
}

/**
 * The event's « Format », when set, then its answered questions under its title, a link opening in a new tab. Nothing
 * when neither is set.
 */
export function EventFacts({ facts, format }: { facts: EventFact[]; format?: EventFormatValue | null }) {
  if (facts.length === 0 && format == null) return null
  const rows = facts.map(fact => ({
    label: fact.name,
    value:
      fact.type === 'link' && isWebLink(fact.value) ? (
        <a href={fact.value} target="_blank" rel="noreferrer" className="text-brand-text break-all hover:underline">
          {fact.value}
        </a>
      ) : fact.type === 'date' ? (
        dayOf(fact.value)
      ) : (
        <span className="whitespace-pre-line">{fact.value}</span>
      ),
  }))
  return (
    <FactList
      facts={[...(format == null ? [] : [{ label: m.event_format_label(), value: eventFormatLabel(format) }]), ...rows]}
    />
  )
}
