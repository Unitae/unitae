import { FormSection } from '@unitae/ui'

import { MapTilesNotice } from '~/features/settings/ui/MapTilesNotice'
import * as m from '~/i18n/paraglide/messages'
import { SettingRow } from '~/shared/ui/SettingRow'
import { Switch } from '~/shared/ui/switch'

interface TerritoryDisplaySectionProps {
  mapTabActivated: boolean
  zoneListActivated: boolean
  zoneCardListActivated: boolean
  pmrActivated: boolean
  /** The instance has a base map; without one, a notice says how to get it. */
  hasMapTiles: boolean
  hasMapArea: boolean
}

/** Settings › Territories, “Display”: what the territories' pages and printed cards show. */
export function TerritoryDisplaySection({
  mapTabActivated,
  zoneListActivated,
  zoneCardListActivated,
  pmrActivated,
  hasMapTiles,
  hasMapArea,
}: TerritoryDisplaySectionProps) {
  return (
    <FormSection title={m.settings_territories_display_title()} description={m.settings_territories_display_hint()}>
      <div className="col-span-full overflow-hidden rounded-lg border bg-card">
        <SettingRow
          htmlFor="map-tab-active"
          title={m.settings_territories_map_tab_label()}
          description={m.settings_territories_map_tab_description()}
        >
          <Switch id="map-tab-active" name="map-tab-active" defaultChecked={mapTabActivated} />
        </SettingRow>
        {!hasMapTiles && <MapTilesNotice hasArea={hasMapArea} />}
        <SettingRow
          htmlFor="zone-list-active"
          title={m.settings_territories_zone_list_label()}
          description={m.settings_territories_zone_list_description()}
        >
          <Switch id="zone-list-active" name="zone-list-active" defaultChecked={zoneListActivated} />
        </SettingRow>
        <SettingRow
          htmlFor="zone-card-list-active"
          title={m.settings_territories_zone_card_list_label()}
          description={m.settings_territories_zone_card_list_description()}
        >
          <Switch id="zone-card-list-active" name="zone-card-list-active" defaultChecked={zoneCardListActivated} />
        </SettingRow>
        <SettingRow
          htmlFor="pmr-active"
          title={m.settings_territories_pmr_label()}
          description={m.settings_territories_pmr_description()}
        >
          <Switch id="pmr-active" name="pmr-active" defaultChecked={pmrActivated} />
        </SettingRow>
      </div>
    </FormSection>
  )
}
