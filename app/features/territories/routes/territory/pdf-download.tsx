import { redirect } from 'react-router'
import { firstPlace, territoryPosition } from '~/features/territories/model/position-map'
import { zoneCenter } from '~/features/territories/model/territory-zone'
import { findTerritoryWithHistory } from '~/features/territories/server/attributions.server'
import { aggregateEntrance } from '~/features/territories/server/buildings.server'
import { listCardOverlays } from '~/features/territories/server/card-overlays.server'
import { getPerimeterPaths } from '~/features/territories/server/perimeter.server'
import { drawPositionMap } from '~/features/territories/server/position-map.server'
import { drawZoneMap } from '~/features/territories/server/print-map.server'
import { showPhoneOnTerritoryCard } from '~/features/territories/server/territory-pdf.server'
import { readZoneState } from '~/features/territories/server/zones-in-use.queries'
import { POSITION_MAP_SIZE, TerritoryDocument, ZONE_MAP_SIZE } from '~/features/territories/ui/TerritoryDocument'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { isDemoCongregation } from '~/shared/domain/demo-mode.server'
import { getBoolSetting } from '~/shared/domain/settings.server'
import { ForbiddenError } from '~/shared/errors/app-error.server'
import { renderPdfResponse, sanitizeFilename } from '~/shared/infra/pdf.server'
import { Permission } from '~/shared/types/permission'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { requireParamId } from '~/shared/utils/params.server'
import type { Route } from './+types/pdf-download'

export async function loader({ params, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const territoryId = requireParamId(params.territoryId, '/territories')

  // Only the reads run in the scope: the maps and the render below take no connection, so a slow PDF never
  // holds one.
  const data = await withScopeFromContext(context, async db => {
    const territory = await findTerritoryWithHistory(db, territoryId, currentUser.congregationId)

    if (territory == null) {
      throw redirect('/territories')
    }

    const canViewTerritories = permissions.has(Permission.CanViewTerritories)
    // Attributions are held by the Member, never the login account: compare with the member id.
    const memberId = currentUser.member?.id ?? null
    const isCurrentlyAttributed =
      memberId != null && territory.attributions.some(a => a.endDate == null && a.publisherId === memberId)

    if (!canViewTerritories && !isCurrentlyAttributed) {
      throw new ForbiddenError()
    }

    const phoneTypeActive = await getBoolSetting(
      db,
      TerritorySettingKey.TerritoryTypePhoneActive,
      currentUser.congregationId,
    )
    const overlays = await listCardOverlays(db)
    const perimeter = await getPerimeterPaths(db)
    const made = await readZoneState(db, currentUser.congregationId, territory)
    const zone = made.by === 'zone' ? made.zone : null
    const withList =
      zone != null && (await getBoolSetting(db, TerritorySettingKey.ZoneCardListActive, currentUser.congregationId))
    return { territory, phoneTypeActive, overlays, perimeter, zone, withList }
  })

  const { territory, phoneTypeActive, overlays, perimeter, zone, withList } = data
  const entrances = territory.entrances.map(aggregateEntrance)
  const marker = zone == null ? firstPlace(entrances) : zoneCenter(zone)
  const position = territoryPosition(marker, overlays, perimeter)
  const [zoneMap, positionMap] = await Promise.all([
    zone == null ? null : drawZoneMap(zone, ZONE_MAP_SIZE, getLocale()),
    position == null ? null : drawPositionMap(position, POSITION_MAP_SIZE, getLocale()),
  ])
  const currentAttribution = territory.attributions.find(a => a.endDate == null)
  const owner = currentAttribution
    ? `${currentAttribution.publisher.firstname} ${currentAttribution.publisher.lastname?.toUpperCase().at(0)}.`
    : undefined
  const ownerFirstname = sanitizeFilename(currentAttribution?.publisher.firstname?.toLowerCase() ?? '')
  const filename = `${m.territory_pdf_filename({ number: sanitizeFilename(territory.number) })}${ownerFirstname.length > 0 ? `__${ownerFirstname}` : ''}.pdf`

  return renderPdfResponse(
    <TerritoryDocument
      name={territory.number}
      kind={territory.kind}
      entrances={entrances}
      zone={zone == null ? null : { map: zoneMap, withList: withList === true }}
      position={positionMap}
      showPhone={showPhoneOnTerritoryCard(phoneTypeActive ?? false)}
      owner={owner}
      restitutionDate={currentAttribution?.lateDate ?? undefined}
      attributionType={currentAttribution?.type}
      attributionCampaign={currentAttribution?.campaignId != null}
    />,
    filename,
    { demo: isDemoCongregation(context.get(congregationContext)) },
  )
}
