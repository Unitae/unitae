import { Status } from '@unitae/ui'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

import type { AttributionState } from '~/features/territories/model/attribution-list'
import type { PmrStatus } from '~/features/territories/model/pmr-status'
import type { Availability } from '~/features/territories/model/territory-availability'
import { kindGround, kindNameOfOne, type TerritoryKindRef } from '~/features/territories/model/territory-kind.type'
import type { TerritoryQuantity } from '~/features/territories/model/territory-quantity.type'
import type { TerritoryHistoryEntry } from '~/features/territories/server/territory-page.queries'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'

import { availabilityLabel, dueText, holderName, STATE_TONE } from './attribution-labels'
import { holdsZoneOnly, territoryExtentLabel, territoryQuantityLabel } from './my-territory-labels'

/** « En retard depuis le 13 sept. · chez Valérie RICHARD », or whether it can go out. */
export function TerritoryStandingStatus({
  current,
  availability,
  today,
}: {
  current: (TerritoryHistoryEntry & { state: AttributionState }) | null
  availability: Availability
  today: string
}) {
  if (current == null) return <Status tone="neutral">{availabilityLabel(availability, today)}</Status>
  // It wraps rather than run off a phone screen: « En retard depuis le 13 sept. · chez Valérie RICHARD ».
  return (
    <Status tone={STATE_TONE[current.state]} className="whitespace-normal">
      {m.territory_page_status_held({ due: dueText(current, today), name: holderName(current.publisher) })}
    </Status>
  )
}

/** « Porte à porte · 139 foyers · 7 entrées · 3 rues · PMR partiel · attribué 6 fois ». */
export function TerritoryFacts({
  kind,
  totals,
  pmr,
  attributed,
}: {
  kind: TerritoryKindRef
  totals: TerritoryQuantity & { streets: number }
  pmr: PmrStatus | null
  /** How many times it was attributed; 0 says nothing. */
  attributed: number
}) {
  // A type counted in entrances: they are said with the streets, or here beside the buildings of its zone.
  const saidWithStreets = kindGround(kind.key) === 'own' && totals.buildings == null
  const zoneOnly = totals.buildings != null && holdsZoneOnly(kind.key, totals.entrances)
  const facts = [
    kindNameOfOne(kind),
    saidWithStreets || zoneOnly ? null : territoryQuantityLabel(kind.key, totals),
    zoneOnly
      ? m.territories_content_zone_only()
      : totals.buildings != null
        ? territoryExtentLabel(totals)
        : `${m.territory_page_count_entrances({ count: totals.entrances })} · ${m.territory_page_count_streets({ count: totals.streets })}`,
    pmr === 'full' ? m.attributions_assign_pmr() : pmr === 'partial' ? m.attributions_assign_pmr_partial() : null,
    attributed > 0 ? m.territory_page_attributed_times({ count: attributed }) : null,
  ].filter((fact): fact is string => fact != null)
  return (
    <span className="flex flex-wrap gap-x-3.5 gap-y-1 text-muted-foreground text-sm tabular-nums">
      {facts.map(fact => (
        <span key={fact}>{fact}</span>
      ))}
    </span>
  )
}

/** In place of the map of a territory made by zone, when the instance has no base map any more. */
export function ZoneMapMissing({ withList }: { withList: boolean }) {
  return (
    <p className="mb-4 text-muted-foreground text-sm">
      {m.territory_zone_no_map_view()}
      {withList && ` ${m.territory_zone_no_map_list()}`}
    </p>
  )
}

/** The previous or next territory of the same kind, in the top bar. */
export function NeighbourLink({
  to,
  query,
  label,
  icon,
}: {
  to: { id: number; number: string } | null
  query: string
  label: (input: { number: string }) => string
  icon: ReactNode
}) {
  if (to == null) return null
  return (
    <Button asChild variant="ghost" size="icon-sm" title={label({ number: to.number })}>
      <Link to={`/territories/territory/${to.id}/view${query}`} aria-label={label({ number: to.number })}>
        {icon}
      </Link>
    </Button>
  )
}
