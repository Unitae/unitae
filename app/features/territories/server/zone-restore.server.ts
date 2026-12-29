import { z } from 'zod'
import { closeZone, type ZonePoint, zoneProblem, zonesOverlap } from '~/features/territories/model/territory-zone'
import type { TransactionClient } from '~/shared/infra/db.server'
import { listDrawnTerritories } from './zone-membership.server'

/** A territory as an archive carries it. One made before zones existed has no `zone` at all. */
export interface ArchivedTerritory {
  number: string
  type: string
  zone?: unknown
}

export interface ZoneRestorePlan {
  /** The zone each territory will have, by number. */
  zones: ReadonlyMap<string, ZonePoint[] | null>
  /** The territories whose archived zone can't be used: broken, or over the zone of another. */
  leftOut: string[]
  /** The territories that lose the zone they have here: the archive changes their type, or gives its ground to another. */
  erased: string[]
}

const ringSchema = z.array(z.object({ lat: z.number(), lng: z.number() }))

function usableRing(value: unknown): ZonePoint[] | null {
  const ring = ringSchema.safeParse(value)
  return ring.success && zoneProblem(ring.data) == null ? closeZone(ring.data) : null
}

/**
 * Which zone each territory of an archive ends up with, so that no two zones of a type overlap, as when they are drawn.
 * The archive's zone replaces the one here. A territory whose archived zone can't be used, or that has none in the
 * archive, keeps its own if it stays of the same type and no zone of the archive covers its ground.
 */
export async function planZoneRestore(
  db: TransactionClient,
  congregationId: number,
  records: ArchivedTerritory[],
): Promise<ZoneRestorePlan> {
  const archived = new Map(records.map(record => [record.number, record]))
  const zones = new Map<string, ZonePoint[] | null>()
  const leftOut: string[] = []
  const drawnHere: string[] = []
  for (const type of new Set([...(await listDrawnKinds(db, congregationId)), ...records.map(record => record.type)])) {
    const here = await listDrawnTerritories(db, congregationId, type)
    const plan = planType(
      [...archived.values()].filter(record => record.type === type),
      here.filter(({ number }) => !archived.has(number)).map(({ zone }) => zone),
      new Map(here.map(({ number, zone }) => [number, zone])),
    )
    for (const [number, zone] of plan.zones) zones.set(number, zone)
    leftOut.push(...plan.leftOut)
    drawnHere.push(...here.map(({ number }) => number))
  }
  return { zones, leftOut, erased: drawnHere.filter(number => archived.has(number) && zones.get(number) == null) }
}

/** The types that have a zone here, whatever their mode. */
async function listDrawnKinds(db: TransactionClient, congregationId: number): Promise<string[]> {
  const kinds = await db.territoryKind.findMany({ where: { congregationId }, select: { key: true } })
  return kinds.map(kind => kind.key)
}

/** The plan for one type: `untouched` are the zones of the territories the archive doesn't have, `own` all those here. */
function planType(
  records: ArchivedTerritory[],
  untouched: ZonePoint[][],
  own: ReadonlyMap<string, ZonePoint[]>,
): Pick<ZoneRestorePlan, 'zones' | 'leftOut'> {
  const zones = new Map<string, ZonePoint[] | null>()
  const leftOut: string[] = []
  const brought: ZonePoint[][] = []
  // The archive's zones first: one kept from here must not push one of them out.
  for (const { number, zone } of records) {
    if (zone == null) continue
    const ring = usableRing(zone)
    if (ring == null || overlapsAny(ring, [...untouched, ...brought])) {
      leftOut.push(number)
      continue
    }
    brought.push(ring)
    zones.set(number, ring)
  }
  for (const { number } of records) {
    if (zones.has(number)) continue
    const kept = own.get(number)
    zones.set(number, kept == null || overlapsAny(kept, brought) ? null : kept)
  }
  return { zones, leftOut }
}

const overlapsAny = (zone: ZonePoint[], others: ZonePoint[][]) => others.some(other => zonesOverlap(zone, other))
