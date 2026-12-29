export { KIND_LETTER } from './model/kind-letter'
// Public client-safe surface of the territories feature.

export { default as BuildingSyncDoneEmail } from './emails/buildings-sync-done'
export { canEnterTerritoriesArea } from './model/area-access'
export type { BaseMap } from './model/base-map.type'
export {
  buildGeoJsonExport,
  type CardOverlay,
  type CardOverlayPath,
  cardOverlayColorSchema,
  cardOverlayNameSchema,
  cardOverlayPathsSchema,
  GeoJsonValidationError,
  parseGeoJsonImport,
} from './model/card-overlay'
export type { EntranceKind } from './model/entrance-kind.type'
export { loanStatus, type TerritoryStatus } from './model/loan-status'
export { type AreaFeature, areaFeature, reachAround } from './model/map-area'
export type { TerritoryAttributionKind } from './model/territory-attribution-kind.type'
export { type KindKey, kindNameOfOne, TerritoryKindKey, type TerritoryKindRef } from './model/territory-kind.type'
export { default as CardOverlayMap } from './ui/CardOverlayMap'
export { ColorPicker } from './ui/ColorPicker'
