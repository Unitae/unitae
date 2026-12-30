import { MapDot } from '@unitae/ui'

import * as m from '~/i18n/paraglide/messages'
import { cn } from '~/shared/utils/utils'
import { LegendBox, LegendItem } from '../editor/EditorLegend'

/** What the pins and the zones mean. Its own pins only for a territory that exists, none for a type never surveyed. */
export function ZoneLegend({ number, surveyed }: { number: string | null; surveyed: boolean }) {
  return (
    <LegendBox>
      {surveyed && <Pins number={number} />}
      <LegendItem mark={<Swatch className="border-brand bg-brand/15" />} label={m.territory_zone_legend_own()} />
      <LegendItem mark={<Swatch className="border-faint bg-faint/10" />} label={m.territory_zone_legend_neighbour()} />
    </LegendBox>
  )
}

function Pins({ number }: { number: string | null }) {
  return (
    <>
      {number != null && (
        <LegendItem mark={<MapDot state="in" size="small" />} label={m.territory_zone_legend_in({ number })} />
      )}
      <LegendItem mark={<MapDot state="add" size="small" />} label={m.territory_zone_tag_enters()} />
      {number != null && (
        <LegendItem mark={<MapDot state="remove" size="small" />} label={m.territory_zone_legend_leaves()} />
      )}
      <LegendItem mark={<MapDot state="free" size="small" />} label={m.territory_zone_legend_none()} />
      <LegendItem mark={<MapDot state="other" size="small" />} label={m.territory_editor_legend_other()} />
    </>
  )
}

function Swatch({ className }: { className: string }) {
  return <span aria-hidden="true" className={cn('h-2.5 w-4 rounded-xs border-2', className)} />
}
