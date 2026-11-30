import { FactList } from '@unitae/ui'
import { getLocale } from '~/i18n/paraglide/runtime'

/** An answered question as the event's page shows it (D15): a person by their name. */
export interface EventFact {
  name: string
  type: string
  value: string
}

/** A local day `YYYY-MM-DD` written out, in the reader's language. */
function dayOf(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat(getLocale(), { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day)),
  )
}

/** The event's answered questions under its title, a link opening in a new tab. Nothing when none is answered. */
export function EventFacts({ facts }: { facts: EventFact[] }) {
  if (facts.length === 0) return null
  return (
    <FactList
      facts={facts.map(fact => ({
        label: fact.name,
        value:
          fact.type === 'link' ? (
            <a href={fact.value} target="_blank" rel="noreferrer" className="break-all text-brand-text hover:underline">
              {fact.value}
            </a>
          ) : fact.type === 'date' ? (
            dayOf(fact.value)
          ) : (
            <span className="whitespace-pre-line">{fact.value}</span>
          ),
      }))}
    />
  )
}
