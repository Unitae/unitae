import { Status } from '@unitae/ui'
import { useEffect, useRef } from 'react'

import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { cn } from '~/shared/utils/utils'
import type { RoadEdge, RoadSearch } from './use-road-edge'

/** The road shown on the map: take it or leave it. */
export function RoadChoice({ road }: { road: RoadEdge }) {
  const apply = useRef<HTMLButtonElement>(null)
  // The button that asked for the road is gone: the keyboard goes on from here.
  useEffect(() => apply.current?.focus({ preventScroll: true }), [])
  return (
    <>
      <Button ref={apply} type="button" size="sm" onClick={road.apply}>
        {m.territory_zone_road_apply()}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={road.cancel}>
        {m.common_cancel()}
      </Button>
    </>
  )
}

/** Looks for the road beside a side, or goes back to the straight line after one was applied. */
export function RoadButtons({ road }: { road: RoadEdge }) {
  return (
    <>
      {road.available && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={road.search.status === 'loading'}
          onClick={road.find}
        >
          {m.territory_zone_road_follow()}
        </Button>
      )}
      {road.canStraighten && (
        <Button type="button" variant="outline" size="sm" onClick={road.straighten}>
          {m.territory_zone_road_straighten()}
        </Button>
      )}
    </>
  )
}

/** What came of the search. Always there, even empty, so that a screen reader hears it change. */
export function RoadState({ search, className }: { search: RoadSearch; className?: string }) {
  return (
    <div aria-live="polite" className={cn('px-0.5 text-muted-foreground text-sm leading-relaxed', className)}>
      {search.status === 'loading' && m.territory_zone_road_loading()}
      {search.status === 'found' && m.territory_zone_road_found()}
      {search.status === 'no-road' && <Status tone="warning">{m.territory_zone_road_none()}</Status>}
      {search.status === 'too-far' && <Status tone="warning">{m.territory_zone_road_too_far()}</Status>}
      {search.status === 'failed' && <Status tone="warning">{m.territory_zone_road_failed()}</Status>}
    </div>
  )
}
