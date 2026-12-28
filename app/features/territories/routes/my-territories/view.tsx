import { SegmentedControl } from '@unitae/ui'
import { Download, MapPin } from 'lucide-react'
import { useState } from 'react'
import { redirect } from 'react-router'

import { groupByStreet, toHolderEntrance } from '~/features/territories/model/holder-territory'
import { loanStatus } from '~/features/territories/model/loan-status'
import { countSurveyedBuildings } from '~/features/territories/model/surveyed-buildings'
import { TerritoryAttributionKind } from '~/features/territories/model/territory-attribution-kind.type'
import { getBaseMap } from '~/features/territories/server/base-map.server'
import { getUserTerritoryDetail } from '~/features/territories/server/my-territories.server'
import { readZoneState } from '~/features/territories/server/zones-in-use.queries'
import { HolderTerritoryFacts, LoanStatus } from '~/features/territories/ui/HolderLoan'
import { HolderTerritoryBody, type HolderView } from '~/features/territories/ui/HolderTerritoryBody'
import {
  territoryExtentLabel,
  territoryKindLabel,
  territoryQuantityLabel,
} from '~/features/territories/ui/my-territory-labels'
import { ZoneMapMissing } from '~/features/territories/ui/TerritoryPageParts'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { congregationContext, currentAccountContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { getBoolSetting, getSetting } from '~/shared/domain/settings.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { Button } from '~/shared/ui/button'
import { PageHeader } from '~/shared/ui/PageHeader'
import { dayStartIn } from '~/shared/utils/date.server'
import { requireParamId } from '~/shared/utils/params.server'
import { cn } from '~/shared/utils/utils'

import type { Route } from './+types/view'

export const meta: Route.MetaFunction = ({ loaderData }) => {
  if (!loaderData) return [{ title: 'Unitae' }]
  return [{ title: m.my_territories_view_meta_title({ number: loaderData.territory.number }) }]
}

export function loader({ params, context }: Route.LoaderArgs) {
  const currentUser = context.get(currentAccountContext)
  const { timezone } = context.get(congregationContext)
  const territoryId = requireParamId(params.territoryId, '/me/territories')
  const memberId = currentUser.member?.id ?? null

  return withScopeFromContext(context, async (db, congregationId) => {
    const attribution = memberId == null ? null : await getUserTerritoryDetail(db, memberId, territoryId)
    if (attribution == null) throw redirect('/me/territories')

    const locale = getLocale()
    const entrances = attribution.territory.entrances.flatMap(entrance => toHolderEntrance(entrance, locale) ?? [])
    const phoneTypeActive = await getBoolSetting(
      db,
      TerritorySettingKey.TerritoryTypePhoneActive,
      currentUser.congregationId,
    )
    const mapTabActive = await getBoolSetting(db, TerritorySettingKey.MapTabActive, currentUser.congregationId)
    const made = await readZoneState(db, congregationId, attribution.territory)
    const zone = made.by === 'zone' ? made.zone : null
    // A territory made by zone is its map: it shows whenever the instance has a base map. For a list, the map also
    // needs the congregation's choice and one building placed on it; without them the list keeps the whole width.
    const placed = entrances.some(entrance => entrance.points.length > 0)
    const holderMap = zone != null || (mapTabActive && placed) ? await getBaseMap(db, currentUser.congregationId) : null

    // The congregation may keep only the map for its zones; without a map, the list is all there is.
    const listShown =
      zone == null ||
      holderMap == null ||
      (await getSetting(db, TerritorySettingKey.ZoneListActive, currentUser.congregationId)) !== 'false'

    return {
      territory: {
        id: attribution.territory.id,
        number: attribution.territory.number,
        type: attribution.territory.type,
      },
      streets: groupByStreet(entrances, locale),
      totals: {
        entrances: entrances.length,
        buildings: zone != null ? countSurveyedBuildings(attribution.territory.entrances) : null,
        // An entrance without a household count still has its phone numbers to call.
        homes: entrances.reduce((sum, entrance) => sum + (entrance.homes || entrance.phones), 0),
        phones: entrances.reduce((sum, entrance) => sum + entrance.phones, 0),
      },
      attribution: {
        startDate: dayStartIn(attribution.startDate, timezone),
        lateDate: dayStartIn(attribution.lateDate, timezone),
        pausedAt: attribution.pausedAt,
        byPhone: attribution.type === TerritoryAttributionKind.Phone,
        campaignName: attribution.campaign?.name ?? null,
        status: loanStatus(dayStartIn(attribution.lateDate, timezone), new Date(), timezone),
      },
      showPhone: phoneTypeActive ?? false,
      map: holderMap,
      listShown,
      zone,
      timeZone: timezone,
    }
  })
}

export default function MyTerritoryView({ loaderData }: Route.ComponentProps) {
  const { territory, streets, totals, attribution, showPhone, map, listShown, zone, timeZone } = loaderData
  // By zone, the territory is its map: on a phone the page opens on it, the list one tap away.
  const [view, setView] = useState<HolderView>(zone != null && map != null ? 'map' : 'list')
  const views = [
    { value: 'list' as const, label: m.my_territories_view_list() },
    { value: 'map' as const, label: m.my_territories_tab_map() },
  ]

  return (
    <div className={cn('flex flex-col', map != null ? 'max-w-6xl' : 'max-w-4xl')}>
      <PageHeader
        // On a phone the map gets the screen: no icon tile above it.
        icon={MapPin}
        iconClassName={view === 'map' ? 'max-xl:hidden' : undefined}
        // « Territoire T01 », as on the manager's page; the printed document keeps its « nº ».
        title={m.territories_view_title({ number: territory.number })}
        titleBadge={<LoanStatus loan={attribution} timeZone={timeZone} form="long" relative="inline" />}
        meta={
          // The map alone on a phone leaves the header to the title and the due date; by zone, where the page opens
          // on the map, one line says what is in it.
          <>
            {zone != null && view === 'map' && (
              <span className="tabular-nums xl:hidden">
                {[
                  territoryKindLabel(territory.type),
                  territoryQuantityLabel(territory.type, totals),
                  territoryExtentLabel(totals),
                ].join(' · ')}
              </span>
            )}
            <div className={cn('contents', view === 'map' && 'max-xl:hidden')}>
              <HolderTerritoryFacts
                type={territory.type}
                totals={totals}
                loan={attribution}
                campaignName={attribution.campaignName}
                byPhone={attribution.byPhone}
                timeZone={timeZone}
              />
            </div>
          </>
        }
        breadcrumbs={[{ label: m.sidebar_my_territories(), to: '/me/territories' }, { label: territory.number }]}
        // The PDF: a labelled button from the tablet up, an icon on the trail's row on a phone.
        trailEnd={
          <Button asChild variant="ghost" size="icon-sm" className="md:hidden">
            <a href={`/territories/territory/${territory.id}/pdf`} aria-label={m.my_territories_download_pdf()}>
              <Download aria-hidden="true" />
            </a>
          </Button>
        }
        actions={
          <Button asChild variant="outline" size="sm" className="max-md:hidden">
            <a href={`/territories/territory/${territory.id}/pdf`}>
              <Download aria-hidden="true" />
              {m.my_territories_download_pdf()}
            </a>
          </Button>
        }
        controls={
          map != null && listShown ? (
            // Side by side from xl; below, one at a time, the switch across the page on a phone.
            <div className="max-md:w-full xl:hidden">
              <SegmentedControl
                className="max-md:w-full"
                options={zone != null ? [...views].reverse() : views}
                value={view}
                onValueChange={setView}
                aria-label={m.my_territories_view_label()}
              />
            </div>
          ) : undefined
        }
      />

      {zone != null && map == null && <ZoneMapMissing />}
      {!listShown && streets.length === 0 && (
        <p className="mb-4 text-muted-foreground text-sm">{m.territory_zone_inside_empty()}</p>
      )}
      <HolderTerritoryBody
        streets={streets}
        territoryType={territory.type}
        showPhone={showPhone}
        map={map == null ? null : { ...map, number: territory.number, zone }}
        view={view}
        onViewChange={setView}
        listShown={listShown}
        whenEmpty={zone != null ? m.territory_zone_inside_empty() : undefined}
      />
    </div>
  )
}
