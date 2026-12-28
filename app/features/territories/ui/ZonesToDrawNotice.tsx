import { Status } from '@unitae/ui'
import { Link } from 'react-router'
import { ZONE_TO_DRAW } from '~/features/territories/model/territory-list'
import * as m from '~/i18n/paraglide/messages'

/** After a type switched to zones: how many of its territories still wait for theirs, and the way to them. */
export function ZonesToDrawNotice({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
      <Status tone="warning" className="whitespace-normal text-foreground">
        {m.territories_zones_to_draw({ count })}
      </Status>
      <Link
        to={`/territories?zone=${ZONE_TO_DRAW}`}
        className="font-medium text-brand-text underline-offset-4 hover:underline"
      >
        {m.territories_zones_to_draw_see({ count })}
      </Link>
    </p>
  )
}
