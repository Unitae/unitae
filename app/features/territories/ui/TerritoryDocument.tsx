import path from 'node:path'
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import { formatAccessSequence } from '~/features/territories/model/access-format'
import type { CardOverlay } from '~/features/territories/model/card-overlay'
import type { PrintMap } from '~/features/territories/model/print-map'
import { shopKindLabels as getShopKindLabels, type ShopKind } from '~/features/territories/model/shop-kind.type'
import { buildTerritoryStaticMapUrl } from '~/features/territories/model/static-map-url'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryAttributionKind } from '~/features/territories/model/territory-attribution-kind.type'
import {
  kindGround,
  kindNameOfOne,
  TerritoryKindKey,
  type TerritoryKindRef,
} from '~/features/territories/model/territory-kind.type'
import { PrintedZoneMap } from '~/features/territories/ui/PrintedZoneMap'
import * as m from '~/i18n/paraglide/messages'
import type { Entrance } from '~/shared/types/entrance'
import { PdfDemoMark } from '~/shared/ui/pdf-demo-mark'
import { registerPdfFonts } from '~/shared/ui/pdf-fonts'

const publicDir = path.join(process.cwd(), 'public')
registerPdfFonts()

const CARD_SIZE = { width: 270, height: 425 }
/** What the card leaves the map of a zone, between a header of three lines at most and its footer. */
export const ZONE_MAP_SIZE = { width: 250, height: 325 }

const styles = StyleSheet.create({
  page: {
    flexDirection: 'column',
    color: '#020617',
    padding: 10,
    justifyContent: 'space-between',
    fontFamily: 'Fira Sans',
  },
  header: {
    fontSize: 16,
    justifyContent: 'space-between',
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  footer: {
    fontSize: 12,
    justifyContent: 'space-between',
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  title: {
    fontWeight: 'extrabold',
  },
  type: {
    fontSize: 12,
    color: '#0f766e',
  },
  primary: {
    fontSize: 12,
    color: '#020617',
  },
  secondary: {
    fontSize: 11,
    color: '#94a3b8',
  },
  alt: {
    fontSize: 11,
    color: '#475569',
  },
  alert: {
    fontSize: 12,
    color: '#ff0000',
    fontStyle: 'italic',
  },
  building: {
    marginTop: 20,
    flexGrow: 1,
  },
  map: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  footerMap: {
    backgroundColor: '#ffffff',
    paddingHorizontal: 20,
    paddingVertical: 15,
    color: '#e6b32f',
    position: 'absolute',
    bottom: 0,
    fontSize: 10,
    width: '100%',
    fontFamily: 'Fira Sans',
    flexDirection: 'row',
    gap: 5,
    alignItems: 'center',
  },
  watermark: {
    color: 'red',
    position: 'absolute',
    fontSize: 40,
    transform: 'rotate(-40deg)',
    top: '40%',
    left: '15%',
    opacity: 0.2,
    fontWeight: 'extrabold',
  },
})

/** What the card of a territory made by zone prints; its zone is drawn. */
export interface ZoneCard {
  /** Null when it could not be drawn: the list takes its place. */
  map: PrintMap | null
  /** The congregation wants the list of addresses on a second page. */
  withList: boolean
}

interface TerritoryDocumentProps {
  name: string
  kind: TerritoryKindRef
  entrances: Entrance[]
  /** Null for a territory made of a list of entrances, or whose zone is still to draw. */
  zone?: ZoneCard | null
  googleMapId: string | undefined
  googleMapKey: string | undefined
  overlays?: CardOverlay[]
  perimeter?: { lat: number; lng: number }[] | null
  showPhone?: boolean
  owner?: string
  restitutionDate?: Date
  attributionType?: TerritoryAttributionKind
  attributionCampaign?: boolean
}

export function TerritoryDocument({
  name,
  kind,
  entrances = [],
  zone = null,
  googleMapKey,
  googleMapId,
  overlays = [],
  perimeter = null,
  showPhone = false,
  owner,
  restitutionDate,
  attributionType = TerritoryAttributionKind.Default,
  attributionCampaign = false,
}: TerritoryDocumentProps) {
  const zoneMap = zone?.map ?? null
  const showListPage = zone == null || zoneMap == null || (zone.withList && entrances.length > 0)
  const header = <CardHeader name={name} kind={kind} entrances={entrances} />
  const footer = (
    <View style={styles.footer}>
      <Text style={styles.alt}>
        {m.territory_doc_checked_out_by()} {owner ?? '........................'}
      </Text>
      <Text style={styles.alt}>
        {m.territory_doc_return_by()} {restitutionDate?.toLocaleDateString('fr') ?? '..................'}
      </Text>
    </View>
  )

  const firstBuilding = entrances[0]?.buildings[0]
  const marker =
    firstBuilding?.latitude != null && firstBuilding.longitude != null
      ? { lat: firstBuilding.latitude, lng: firstBuilding.longitude }
      : null
  const hasPerimeterFallback = perimeter != null && perimeter.length >= 3
  const showMapPage =
    zoneMap == null &&
    googleMapKey != null &&
    googleMapKey.length > 0 &&
    (marker != null || overlays.length > 0 || hasPerimeterFallback)

  return (
    <Document>
      {zoneMap != null && (
        <Page size={CARD_SIZE} style={styles.page}>
          <View>{header}</View>
          <PrintedZoneMap map={zoneMap} />
          {footer}
          <DocumentWaterMark type={attributionType} isCampaign={attributionCampaign} />
          <PdfDemoMark />
        </Page>
      )}
      {showListPage && (
        <Page size={CARD_SIZE} style={styles.page}>
          <View>
            {header}
            {zone != null && entrances.length === 0 && <Text style={styles.alt}>{m.territory_zone_no_map_view()}</Text>}
            {entrances.map(entrance => {
              if (kindGround(kind.key) === 'businesses') {
                return <CommerceInformations key={entrance.id} entrance={entrance} />
              }

              return <EntranceInformations key={entrance.id} entrance={entrance} canShowPhone={showPhone} />
            })}
          </View>
          {footer}
          <DocumentWaterMark type={attributionType} isCampaign={attributionCampaign} />
          <PdfDemoMark />
        </Page>
      )}
      {showMapPage && googleMapKey != null && (
        <Page size={CARD_SIZE} style={styles.map}>
          <Image
            src={buildTerritoryStaticMapUrl({
              apiKey: googleMapKey,
              mapId: googleMapId,
              size: '300x450',
              scale: 2,
              marker,
              overlays,
              perimeter,
            })}
          />
          <View style={styles.footerMap}>
            <Image src={path.join(publicDir, 'marker-google.jpg')} style={{ height: 20 }} />
            <Text>{m.territory_doc_map_position()}</Text>
          </View>
          <PdfDemoMark />
        </Page>
      )}
    </Document>
  )
}

interface CardHeaderProps {
  name: string
  kind: TerritoryKindRef
  entrances: Entrance[]
}

const phonesOf = (entrances: Entrance[]) => entrances.reduce((sum, entrance) => sum + (entrance.phones ?? 0), 0)
/** An entrance without a household count still has its phone numbers to call. */
const homesOf = (entrances: Entrance[]) =>
  entrances.reduce((sum, entrance) => sum + ((entrance.homes ?? 0) || (entrance.phones ?? 0)), 0)

function CardHeader({ name, kind, entrances }: CardHeaderProps) {
  const ground = kindGround(kind.key)
  let content = `${entrances.length} ${m.territory_doc_unit_entrances()}`
  if (ground === 'phones') content = `${phonesOf(entrances)} ${m.territory_doc_unit_phones()}`
  if (ground === 'homes') content = `${homesOf(entrances)} ${m.territory_doc_unit_homes()}`
  // A market or a station: nothing in its zone was surveyed, and nothing has to be.
  if (ground === 'own' && entrances.length === 0) content = ''
  return (
    <>
      <View style={styles.header}>
        <Text style={styles.title}>{m.territory_doc_title({ name })}</Text>
        <Text style={styles.alt}>{content}</Text>
      </View>
      <TypeInformations kind={kind} />
    </>
  )
}

function DocumentWaterMark({ type, isCampaign }: { type: TerritoryAttributionKind; isCampaign: boolean }) {
  if (isCampaign) {
    return <Text style={styles.watermark}>{m.territory_doc_watermark_campaign()}</Text>
  }

  if (type === TerritoryAttributionKind.Phone) {
    return (
      <Text style={[styles.watermark, { color: '#0f766e', left: '10%' }]}>{m.territory_doc_watermark_phones()}</Text>
    )
  }

  return null
}

/** The type under the number; nothing for door to door, which most cards are. */
function TypeInformations({ kind }: { kind: TerritoryKindRef }) {
  if (kind.key === TerritoryKindKey.Classical && kind.name == null) return null
  return (
    <Text style={styles.type}>
      {kind.key === TerritoryKindKey.Commerces ? m.territory_doc_type_commerce() : kindNameOfOne(kind)}
    </Text>
  )
}

function EntranceInformations({ entrance, canShowPhone }: { entrance: Entrance; canShowPhone: boolean }) {
  const firstBuilding = entrance.buildings[0]
  const numbers = entrance.buildings.map(building => building.number).join(', ')
  const phones = entrance.phones ?? 0

  const accessText = formatAccessSequence(entrance)
  const hasCode =
    (entrance.accesses ?? []).some(a => a.type === TerritoryAccess.Code) || entrance.access === TerritoryAccess.Code

  return (
    <View key={entrance.id} style={styles.building}>
      <Text style={styles.primary}>
        {numbers} {firstBuilding.street}, {firstBuilding.zip}
      </Text>
      <Text style={styles.secondary}>
        {accessText.length > 0 && `${accessText}. `}
        {hasCode && entrance.isOpenEarly === true && `${m.territory_doc_open_morning()} `}
        {hasCode && entrance.isMailboxOpen === true && `${m.territory_doc_mailbox_accessible()} `}
        {canShowPhone && phones > 0 && m.territory_doc_phone_abbr({ count: phones })}
      </Text>
      {entrance.notes.length > 0 && <Text style={styles.alert}>{entrance.notes}</Text>}
    </View>
  )
}

function CommerceInformations({ entrance }: { entrance: Entrance }) {
  const firstBuilding = entrance.buildings[0]
  const numbers = entrance.buildings.map(building => building.number).join(', ')

  const shopLabel = getShopKindLabels()[entrance.shopKind as ShopKind] ?? m.territory_doc_shop_fallback()

  return (
    <View key={entrance.id} style={styles.building}>
      <Text style={styles.primary}>
        {numbers} {firstBuilding.street}, {firstBuilding.zip}
      </Text>
      <Text style={styles.secondary}>{shopLabel}. </Text>
      {entrance.notes.length > 0 && <Text style={styles.alert}>{entrance.notes}</Text>}
    </View>
  )
}
