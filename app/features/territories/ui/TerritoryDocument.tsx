import path from 'node:path'
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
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
  // Out of the flow, so it can repeat at the bottom of every page a list takes; `listPage` keeps its room.
  listPage: {
    color: '#020617',
    padding: 10,
    paddingBottom: 34,
    fontFamily: 'Fira Sans',
  },
  listFooter: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    right: 10,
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
  },
  intro: {
    marginTop: 12,
    fontSize: 11,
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
  /** The congregation wants the list of addresses after the map. Without it, only those with a note follow. */
  withList: boolean
  /** Where the zone is, for the page that shows the congregation's territory. */
  center: { lat: number; lng: number }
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
  const noted = showListPage ? [] : entrances.filter(entrance => entrance.notes.trim() !== '')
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

  const watermark = <DocumentWaterMark type={attributionType} isCampaign={attributionCampaign} />

  const marker = zone?.center ?? positionOf(entrances[0])
  const hasMapPage = marker != null || isTerritoryDrawn(overlays, perimeter)

  return (
    <Document>
      {zoneMap != null && (
        <Page size={CARD_SIZE} style={styles.page}>
          <View>{header}</View>
          <PrintedZoneMap map={zoneMap} />
          {footer}
          {watermark}
          <PdfDemoMark />
        </Page>
      )}
      {showListPage && (
        <ListPages header={header} footer={footer} watermark={watermark}>
          {zone != null && entrances.length === 0 && <Text style={styles.alt}>{m.territory_zone_no_map_view()}</Text>}
          {entrances.map(entrance => {
            if (kindGround(kind.key) === 'businesses') {
              return <CommerceInformations key={entrance.id} entrance={entrance} />
            }

            return <EntranceInformations key={entrance.id} entrance={entrance} canShowPhone={showPhone} />
          })}
        </ListPages>
      )}
      {noted.length > 0 && (
        <ListPages header={header} footer={footer} watermark={watermark}>
          <Text style={styles.intro}>{m.territory_doc_notes_intro()}</Text>
          {noted.map(entrance => (
            <AddressBlock key={entrance.id} entrance={entrance} />
          ))}
        </ListPages>
      )}
      {hasMapPage && googleMapKey != null && googleMapKey !== '' && (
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

/** Whether the congregation drew its territory: its zones, or the boundary in their place. */
function isTerritoryDrawn(overlays: CardOverlay[], perimeter: { lat: number; lng: number }[] | null): boolean {
  return overlays.length > 0 || (perimeter != null && perimeter.length >= 3)
}

function positionOf(entrance: Entrance | undefined): { lat: number; lng: number } | null {
  const building = entrance?.buildings[0]
  if (building?.latitude == null || building.longitude == null) return null
  return { lat: building.latitude, lng: building.longitude }
}

/** Addresses, over as many pages as they take: who has the territory and until when is at the bottom of each. */
function ListPages({
  header,
  footer,
  watermark,
  children,
}: {
  header: ReactNode
  footer: ReactNode
  watermark: ReactNode
  children: ReactNode
}) {
  return (
    <Page size={CARD_SIZE} style={styles.listPage}>
      <View>
        {header}
        {children}
      </View>
      <View style={styles.listFooter} fixed>
        {footer}
      </View>
      {watermark}
      <PdfDemoMark />
    </Page>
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

// About what a line of the card holds, and how many lines fit under an address with room to spare. A block kept whole
// is cut at the bottom of the page when it is taller than one: past this, it may run onto the next page.
const NOTE_LINE_LENGTH = 32
const NOTE_LINES_KEPT_WHOLE = 15

function linesOf(notes: string): number {
  return notes.split('\n').reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / NOTE_LINE_LENGTH)), 0)
}

/** An address, what is known of it and its note, kept on one page unless the note is very long. */
function AddressBlock({ entrance, infos = '' }: { entrance: Entrance; infos?: string }) {
  const [first] = entrance.buildings
  const numbers = entrance.buildings.map(building => building.number).join(', ')
  const notes = entrance.notes.trim()

  return (
    <View style={styles.building} wrap={linesOf(notes) > NOTE_LINES_KEPT_WHOLE}>
      <Text style={styles.primary}>
        {numbers} {first.street}, {first.zip}
      </Text>
      {infos !== '' && <Text style={styles.secondary}>{infos}</Text>}
      {notes !== '' && <Text style={styles.alert}>{notes}</Text>}
    </View>
  )
}

function EntranceInformations({ entrance, canShowPhone }: { entrance: Entrance; canShowPhone: boolean }) {
  const phones = entrance.phones ?? 0
  const accessText = formatAccessSequence(entrance)
  const hasCode =
    (entrance.accesses ?? []).some(a => a.type === TerritoryAccess.Code) || entrance.access === TerritoryAccess.Code
  const infos = [
    accessText !== '' ? `${accessText}.` : '',
    hasCode && entrance.isOpenEarly === true ? m.territory_doc_open_morning() : '',
    hasCode && entrance.isMailboxOpen === true ? m.territory_doc_mailbox_accessible() : '',
    canShowPhone && phones > 0 ? m.territory_doc_phone_abbr({ count: phones }) : '',
  ]

  return <AddressBlock entrance={entrance} infos={infos.filter(Boolean).join(' ')} />
}

function CommerceInformations({ entrance }: { entrance: Entrance }) {
  const shopLabel = getShopKindLabels()[entrance.shopKind as ShopKind] ?? m.territory_doc_shop_fallback()
  return <AddressBlock entrance={entrance} infos={`${shopLabel}.`} />
}
