import type JsZip from 'jszip'
import type { TerritoryKindMode } from '~/database/generated/client'
import {
  freeKindLetter,
  KIND_LETTER,
  kindName,
  seedBuiltInTerritoryKinds,
  TerritoryKindKey,
} from '~/features/territories/index.server'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { stripDiacritics } from '~/shared/utils/strip-diacritics'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

/** A type as an archive carries it: `mode` from 2.51 on, the four last from 2.52 on. */
interface ArchivedKind {
  id?: number
  key: string
  name: string | null
  mode?: unknown
  letter?: unknown
  durationDays?: unknown
  isSurveyed?: boolean
  entranceName?: string | null
}

/** The type here each archived one becomes, by its key in the archive. */
export type ImportedKinds = ReadonlyMap<string, { id: number; key: string }>

// The types every congregation had before it could create its own, with the letter each gets when the archive has none.
const FORMER_LETTERS: Record<string, string> = {
  // biome-ignore-start lint/style/useNamingConvention: the stored keys
  Hotel: 'H',
  Univ: 'U',
  Laundromat: 'L',
  // biome-ignore-end lint/style/useNamingConvention: the stored keys
}
const BUILT_IN_KEYS: string[] = Object.values(TerritoryKindKey)

/**
 * The key of the type an archived entrance was surveyed for; null for homes and businesses, which belong to built-in
 * types. Up to 2.51 a university's entrance was a "Campus".
 */
export function surveyedKeyOf(kind: string): string | null {
  if (kind === 'Residential' || kind === 'Commerce') return null
  return kind === 'Campus' ? 'Univ' : kind
}

/**
 * The types an archive brings: the built-in ones, and those of the congregation. Up to 2.51 every archive listed hotels
 * and universities: one nothing in the archive uses is left out, as the migration removed it. Laundromats are only
 * known by their entrances, and the oldest archives list no type at all.
 */
async function readArchivedKinds(zip: JsZip): Promise<ArchivedKind[]> {
  const listed = await readNdjsonFile<ArchivedKind>(zip, 'territory-kinds')
  const territories = await readNdjsonFile<{ type: string }>(zip, 'territories')
  const entrances = await readNdjsonFile<{ kind: string }>(zip, 'building-entrances')
  const used = new Set([
    ...territories.map(({ type }) => type),
    ...entrances.map(({ kind }) => surveyedKeyOf(kind)).filter(key => key != null),
  ])
  const kept = listed.filter(({ key, letter }) => letter != null || FORMER_LETTERS[key] == null || used.has(key))
  const known = new Set(kept.map(({ key }) => key))
  const unlisted = [...BUILT_IN_KEYS, ...Object.keys(FORMER_LETTERS).filter(key => used.has(key))]
  return [...kept, ...unlisted.filter(key => !known.has(key)).map(key => ({ key, name: null }))]
}

interface Who {
  congregationId: number
  /** Who imports, for the audit log. */
  actorId?: number
}

interface Rules {
  mode?: TerritoryKindMode
  durationDays: number
}

interface KindHere {
  id: number
  key: string
  name: string | null
  mode: TerritoryKindMode
  letter: string
  isBuiltIn: boolean
  isSurveyed: boolean
  entranceName: string | null
  durationDays: number
}

function listKindsHere(db: TransactionClient, congregationId: number): Promise<KindHere[]> {
  return db.territoryKind.findMany({
    where: { congregationId },
    select: {
      id: true,
      key: true,
      name: true,
      mode: true,
      letter: true,
      isBuiltIn: true,
      isSurveyed: true,
      entranceName: true,
      durationDays: true,
    },
    orderBy: { id: 'asc' },
  })
}

/** The type here an archived one is: of the same key, or, for one a congregation created, of the same name. */
function findHere(archived: ArchivedKind, here: KindHere[], archivedKeys: ReadonlySet<string>): KindHere | undefined {
  const sameKey = here.find(({ key }) => key === archived.key)
  if (sameKey != null || BUILT_IN_KEYS.includes(archived.key)) return sameKey
  const name = stripDiacritics(kindName(archived))
  return here.find(kind => !kind.isBuiltIn && !archivedKeys.has(kind.key) && stripDiacritics(kindName(kind)) === name)
}

/** The key each archived type will have here, to say what the import does before it starts. */
export async function matchArchivedKinds(
  zip: JsZip,
  db: TransactionClient,
  congregationId: number,
): Promise<ReadonlyMap<string, string>> {
  const archived = await readArchivedKinds(zip)
  const here = await listKindsHere(db, congregationId)
  const keys = new Set(archived.map(({ key }) => key))
  return new Map(archived.map(kind => [kind.key, findHere(kind, here, keys)?.key ?? kind.key]))
}

/**
 * Restores the types, everything set on them as in the archive. One the congregation already has keeps its letter: its
 * territories have it in their number. It also keeps its name when another type took the archive's. One that arrives takes the letter of the archive, or one close to it when another
 * type has that one here. To call with the types locked (`lockKinds`), and before the territories and entrances.
 */
export async function importTerritoryKinds(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  who: Who,
): Promise<ImportedKinds> {
  const { congregationId } = who
  await seedBuiltInTerritoryKinds(db, congregationId)
  const archived = await readArchivedKinds(zip)
  const here = await listKindsHere(db, congregationId)
  const keys = new Set(archived.map(({ key }) => key))
  const formerDays = await readFormerDurations(zip)
  const letters = new Set(here.map(({ letter }) => letter))
  const imported = new Map<string, { id: number; key: string }>()

  for (const record of archived) {
    const existing = findHere(record, here, keys)
    const mode = modeOf(record)
    const rules = {
      ...(mode != null ? { mode } : {}),
      durationDays: daysOf(record) ?? formerDays(record.key) ?? existing?.durationDays ?? 120,
    }
    if (existing != null) await updateKind(db, who, { record, existing, here, rules })
    const kind = existing ?? (await createKind(db, congregationId, record, rules, letters))
    imported.set(record.key, { id: kind.id, key: kind.key })
    if (record.id != null) idMap.set('territory-kinds', record.id, kind.id)
  }
  return imported
}

async function updateKind(
  db: TransactionClient,
  { congregationId, actorId }: Who,
  { record, existing, here, rules }: { record: ArchivedKind; existing: KindHere; here: KindHere[]; rules: Rules },
) {
  const own = existing.isBuiltIn ? {} : ownColumns(record, existing, here)
  await db.territoryKind.update({
    where: { id_congregationId: { id: existing.id, congregationId } },
    data: { ...rules, ...own },
  })
  // The names the next types are compared with.
  Object.assign(existing, own)
  if (rules.mode == null || rules.mode === existing.mode) return
  await auditInTransaction(db, {
    action: AuditAction.TerritoryKindModeChanged,
    congregationId,
    actorId,
    entityType: 'TerritoryKind',
    entityId: existing.id,
    metadata: { key: existing.key, mode: { from: existing.mode, to: rules.mode } },
  })
}

/** An entrance already surveyed here keeps its type surveyed, whatever the archive says. */
function ownColumns(record: ArchivedKind, existing: KindHere, here: KindHere[]) {
  const named = stripDiacritics(kindName(record))
  const taken = here.some(kind => kind.id !== existing.id && stripDiacritics(kindName(kind)) === named)
  return {
    name: taken ? existing.name : (record.name ?? existing.name),
    isSurveyed: existing.isSurveyed || isSurveyed(record),
    entranceName: record.entranceName ?? existing.entranceName,
  }
}

async function createKind(
  db: TransactionClient,
  congregationId: number,
  record: ArchivedKind,
  rules: Rules,
  letters: Set<string>,
) {
  const wanted =
    typeof record.letter === 'string' && KIND_LETTER.test(record.letter)
      ? record.letter
      : (FORMER_LETTERS[record.key] ?? 'X')
  const letter = freeKindLetter(wanted, letters, record.name ?? '')
  if (letter == null) throw new Error(`No letter left for the territory type ${record.key}`)
  letters.add(letter)
  return await db.territoryKind.create({
    data: {
      key: record.key,
      name: record.name,
      isBuiltIn: false,
      letter,
      isSurveyed: isSurveyed(record),
      entranceName: record.entranceName ?? null,
      ...rules,
      congregationId,
    },
    select: { id: true, key: true },
  })
}

function modeOf({ mode }: ArchivedKind): TerritoryKindMode | null {
  return mode === 'Zone' || mode === 'Entrance' ? mode : null
}

/** A type made by entrance always has its entrance, and up to 2.51 so did every one a congregation has now. */
function isSurveyed(record: ArchivedKind): boolean {
  return modeOf(record) !== 'Zone' || (record.isSurveyed ?? true)
}

function daysOf({ durationDays }: ArchivedKind): number | null {
  return typeof durationDays === 'number' && Number.isInteger(durationDays) && durationDays > 0 ? durationDays : null
}

const WHOLE_NUMBER = /^\d{1,5}$/

/**
 * Up to 2.51 the durations were settings, one for phones, one for businesses and one for the rest. Read as the migration
 * read them, the older setting in months holding where the one in days was never saved.
 */
async function readFormerDurations(zip: JsZip): Promise<(key: string) => number | null> {
  const settings = await readNdjsonFile<{ key: string; value: string | null }>(zip, 'settings')
  const days = (key: string) => {
    const value = settings.find(setting => setting.key === key)?.value
    return value != null && WHOLE_NUMBER.test(value) && Number(value) > 0 ? Number(value) : null
  }
  return key => {
    if (key === 'Phone') return days(TerritorySettingKey.AttributionPhoneDurationDays)
    if (key === 'Commerces') return days(TerritorySettingKey.AttributionCommerceDurationDays)
    const months = days(TerritorySettingKey.AttributionDefaultDurationMonths)
    return days(TerritorySettingKey.AttributionDefaultDurationDays) ?? (months == null ? null : months * 30)
  }
}
