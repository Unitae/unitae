import { Building2 } from 'lucide-react'
import { Link } from 'react-router'

import type { EditorEntrance } from '~/features/territories/model/editor-entrance.type'
import type { DraftRow, StreetGroup } from '~/features/territories/model/territory-draft'
import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { cn } from '~/shared/utils/utils'
import { addressOf, rowCount, unitOf } from '../editor/editor-labels'

interface ZoneEntranceListProps {
  /** What the zone holds, or the entrances of a territory that still goes by its list. */
  title: string
  groups: StreetGroup[]
  kind: TerritoryKindKey
  selectedId: number | null
  hotId: number | null
  /** What to say of a zone with nothing in it; null when there is no zone to speak of. */
  empty: string | null
  onPick: (entrance: EditorEntrance) => void
  onHover: (id: number | null) => void
}

/** What the zone holds, by street. Only read: the zone decides, so nothing is added or removed here. */
export function ZoneEntranceList(props: ZoneEntranceListProps) {
  const { title, groups, kind, empty } = props
  const unit = unitOf(kind)
  if (groups.length === 0 && empty == null) return null
  return (
    <section aria-labelledby="editor-zone-entrances" className="flex flex-col pb-2">
      <div className="flex items-baseline gap-2 px-5 pt-4 pb-1.5">
        <h2 id="editor-zone-entrances" className="flex-1 font-semibold text-base">
          {title}
        </h2>
        {unit != null && groups.length > 0 && <span className="text-faint text-xs">{unit}</span>}
      </div>
      {groups.length === 0 && <p className="mx-5 mt-1 text-muted-foreground text-sm leading-relaxed">{empty}</p>}
      {groups.map(group => (
        <div key={group.street}>
          <div aria-hidden="true" className="px-5 pt-2 pb-1 font-medium text-faint text-xs">
            {group.street}
          </div>
          <ul aria-label={group.street}>
            {group.rows.map(row => (
              <ZoneEntranceRow key={row.entrance.id} row={row} {...props} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

function ZoneEntranceRow({ row, kind, selectedId, hotId, onPick, onHover }: ZoneEntranceListProps & { row: DraftRow }) {
  const { entrance, change } = row
  const placed = entrance.latitude != null && entrance.longitude != null
  const count = rowCount(kind, entrance)
  return (
    <li
      className={cn(
        'flex h-10 items-center gap-2.5 px-5 transition-colors duration-(--u-duration-fast) hover:bg-hover max-md:h-12',
        entrance.id === hotId && 'bg-hover',
        entrance.id === selectedId && 'bg-selected',
      )}
      onMouseEnter={() => onHover(entrance.id)}
      onMouseLeave={() => onHover(null)}
    >
      <button
        type="button"
        onClick={() => onPick(entrance)}
        disabled={!placed}
        className="min-w-0 flex-1 truncate text-left text-sm tabular-nums outline-none focus-visible:underline disabled:cursor-default"
      >
        <span className="font-semibold">{entrance.address.number}</span> {entrance.address.street}
      </button>
      {change != null && (
        <span className="inline-flex h-5 shrink-0 items-center rounded-sm bg-brand-soft px-1.5 font-medium text-brand-text text-xs">
          {m.territory_zone_tag_enters()}
        </span>
      )}
      {!placed && (
        <>
          <span
            className="inline-flex h-5 shrink-0 items-center rounded-sm bg-hover px-1.5 font-medium text-faint text-xs"
            title={m.territory_editor_no_position_title()}
          >
            {m.territory_editor_tag_no_position()}
          </span>
          <Button asChild variant="ghost" size="icon-sm" className="text-muted-foreground max-md:size-11">
            <Link
              to={`/territories/building/${entrance.buildingId}/view`}
              target="_blank"
              rel="noopener"
              aria-label={m.territory_editor_place_building({ address: addressOf(entrance) })}
            >
              <Building2 aria-hidden="true" />
            </Link>
          </Button>
        </>
      )}
      {count != null && <span className="text-faint text-sm tabular-nums">{count}</span>}
    </li>
  )
}
