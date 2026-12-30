import { lazy, type ReactNode, type RefObject } from 'react'

import type { BaseMap } from '~/features/territories/model/base-map.type'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import type { ZoneSide } from '~/features/territories/model/zone-road'
import type { NeighbourZone } from '~/features/territories/model/zoning.type'
import { type EditorMapFocus, EditorMapFrame, type EditorMapLayerProps } from '../editor/EditorMap'
import type { ZoneStage } from './use-zone-editor'

// Its own chunk, like the editor by entrance: MapLibre and terra-draw are heavy and need the browser.
const loadCanvas = () => import('./ZoneMapCanvas')
if (typeof window !== 'undefined') loadCanvas().catch(() => undefined)
const ZoneMapCanvas = lazy(loadCanvas)

/** What the map draws and reports, beyond the frame's own props. */
export interface ZoneMapLayerProps
  extends Pick<EditorMapLayerProps, 'bboxUrl' | 'own' | 'draft' | 'center' | 'legend' | 'onSelect' | 'onHover'> {
  /** Bumped when others may have changed the entrances: they are fetched again. */
  refreshKey: number
  selectedId: number | null
  hotId: number | null
  focus: EditorMapFocus | null
  zone: ZonePoint[] | null
  neighbours: NeighbourZone[]
  /** The neighbours the zone overlaps. */
  touched: NeighbourZone[]
  stage: ZoneStage
  /** Bumped when the drawing must start afresh: another zone's handles, or a new zone's points. */
  revision: number
  /** The point of the zone picked, to remove it. */
  corner: number | null
  onCorner: (index: number | null) => void
  /** The side picked to follow a road, and the road found for it or for the last side laid. */
  side: ZoneSide | null
  road: ZonePoint[] | null
  onSide: (index: number | null) => void
  /** How many points are laid while drawing, and whether the last ones are a road's. */
  onLaid: (count: number, endsOnRoad: boolean) => void
  onReshaped: (points: ZonePoint[]) => void
  /** What the page's buttons ask of the drawing, once the map is there. */
  controls: RefObject<ZoneDrawingControls | null>
  /** The phone's bar over the map: there, the column with its buttons is a tab away. */
  bar: ReactNode
}

export interface ZoneDrawingControls {
  /** The last point, or the last road whole. */
  undoPoint: () => void
  closeZone: () => void
  /** The side between the last two points laid. */
  lastSide: () => ZoneSide | null
  /** Puts a road in place of that side. */
  layRoad: (points: ZonePoint[]) => void
  /** Takes the last road back: its side is straight again. */
  straighten: () => void
}

interface ZoneMapProps extends ZoneMapLayerProps {
  map: BaseMap
  label: string
  card: ReactNode
  className?: string
}

/** The zone editor's map: the zone, those around it, the entrances, and the drawing itself. */
export function ZoneMap({ map, label, card, className, ...layer }: ZoneMapProps) {
  return (
    <EditorMapFrame label={label} card={card} className={className}>
      {canvas => <ZoneMapCanvas tiles={map.tiles} area={map.area} {...layer} {...canvas} />}
    </EditorMapFrame>
  )
}
