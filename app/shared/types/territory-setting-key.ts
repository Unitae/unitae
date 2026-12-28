export enum TerritorySettingKey {
  TerritoryZipCodes = 'zips',
  BanoUrl = 'bano-url',
  ProspectionValidity = 'prospection-validity',
  TerritoryTypePhoneActive = 'phone-territory-active',
  /** @deprecated use AttributionDefaultDurationDays */
  AttributionDefaultDurationMonths = 'attribution-default-duration-months',
  AttributionDefaultDurationDays = 'attribution-default-duration-days',
  AttributionPhoneDurationDays = 'attribution-phone-duration-days',
  AttributionCommerceDurationDays = 'attribution-commerce-duration-days',
  /** The map on « Mes territoires », for the territories made by entrance. Off until someone turns it on. */
  MapTabActive = 'map-tab-active',
  /** The list of addresses on « Mes territoires », for the territories made by zone. On until someone turns it off. */
  ZoneListActive = 'zone-list-active',
  PmrActive = 'pmr-active',
}
