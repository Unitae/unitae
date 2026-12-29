// Public server-only surface of the territories feature.

export { CampaignRegularEndAction, CampaignRegularStartAction } from './model/campaign-lifecycle.type'
// Also in index.ts, which the worker can't load: its map components import a script that only runs in a browser.
export { surveyedEntranceName } from './model/entrance-kind.type'
export { freeKindLetter, KIND_LETTER } from './model/kind-letter'
export { kindName, TerritoryKindKey } from './model/territory-kind.type'
export { findAttributablePublishers } from './server/attributable-publishers.queries'
export * as attributionAggregate from './server/attribution.aggregate'
export { findActiveAttributionsForPublisher } from './server/attributions.server'
export { getBaseMap } from './server/base-map.server'
export { settleEndedCampaignLoans } from './server/campaign-settlement.workflow'
export {
  createCardOverlay,
  deleteCardOverlay,
  listCardOverlays,
  updateCardOverlay,
} from './server/card-overlays.server'
export { computeEntranceCentroid } from './server/compute-entrance-centroid'
export { followPhoneTypeSwitch, followZonesEverywhere } from './server/follow-zones.server'
export { getMapArea, type MapArea } from './server/map-area.queries'
export { territoryNotifications } from './server/notifications.server'
export { assertAllowedOpenDataUrl, banoUrlWriteError } from './server/open-data-allowlist.server'
export { clearPerimeter, getPerimeter, setPerimeter } from './server/perimeter.server'
export { KindInCampaignError, removeTerritoryKind } from './server/remove-territory-kind.server'
export {
  createTerritoryKind,
  type KindRules,
  KindTakenError,
  NoBaseMapError,
  type OwnKindInput,
  updateBuiltInKind,
  updateOwnKind,
} from './server/save-territory-kind.server'
export { getAllowedZips, parseZips, serializeZips } from './server/settings.server'
export { getKindAllowedRoleIds, listTerritoryKindsWithRoles } from './server/territory-kinds.queries'
export { seedBuiltInTerritoryKinds } from './server/territory-kinds.server'
export { lockKinds, lockKindsMadeByZone } from './server/zone-membership.server'
export { planZoneRestore } from './server/zone-restore.server'
