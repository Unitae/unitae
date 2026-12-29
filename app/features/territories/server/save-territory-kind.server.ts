import { randomUUID } from 'node:crypto'
import type { TerritoryKindMode } from '~/database/generated/client'
import { surveyedEntranceName } from '~/features/territories/model/entrance-kind.type'
import { freeKindLetter, KIND_LETTER } from '~/features/territories/model/kind-letter'
import type { TerritoryKind } from '~/features/territories/model/territory-kind'
import {
  type KindKey,
  kindName,
  kindNameOfOne,
  TerritoryKindKey,
  type TerritoryKindRef,
} from '~/features/territories/model/territory-kind.type'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { getBoolSetting, setSetting } from '~/shared/domain/settings.server'
import { ConflictError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { getMapTiles } from '~/shared/infra/map-tiles.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { stripDiacritics } from '~/shared/utils/strip-diacritics'
import { followPhoneTypeSwitch, followZonesEverywhere } from './follow-zones.server'
import { listTerritoryKinds } from './territory-kinds.queries'
import { setKindAllowedRoles } from './territory-kinds.server'
import { lockKinds } from './zone-membership.server'

/** What can be set on any type. */
export interface KindRules {
  mode: TerritoryKindMode
  durationDays: number
  /** The roles that may receive its territories; none means any publisher. */
  allowedRoleIds: number[]
}

/** What can be set on a type of the congregation. */
export interface OwnKindInput extends KindRules {
  name: string
  letter: string
  /** Whether the building survey asks for its entrance. Always, for a type made by entrance. */
  isSurveyed: boolean
  entranceName: string
}

interface Who {
  congregationId: number
  actorId: number
}

/** Another type already has this name, or this letter. */
export class KindTakenError extends ConflictError {
  constructor(
    readonly field: 'name' | 'letter',
    readonly by: TerritoryKindRef,
    readonly letter: string,
    /** One or two letters nobody has, close to the one refused; empty when none is left. */
    readonly suggestion: string,
  ) {
    super(`territory_kind_${field}_taken`)
  }
}

/** Drawing a zone takes a map: without a base map, no type can start being made by zone. */
export class NoBaseMapError extends ConflictError {
  constructor() {
    super('no_base_map')
  }
}

export async function createTerritoryKind(db: TransactionClient, who: Who, input: OwnKindInput): Promise<KindKey> {
  const { congregationId, actorId } = who
  await lockKinds(db, congregationId)
  if (input.mode === 'Zone') assertBaseMap()
  const own = ownColumns(input)
  assertFree(await listTerritoryKinds(db, congregationId), own)

  // Its key says nothing of it, and never comes back: an archive could not mistake it for another type.
  const kind = await db.territoryKind.create({
    data: {
      key: randomUUID(),
      isBuiltIn: false,
      ...own,
      mode: input.mode,
      durationDays: input.durationDays,
      congregationId,
    },
    select: { id: true, key: true },
  })
  await setKindAllowedRoles(db, kind.key, input.allowedRoleIds, congregationId, actorId)

  audit({
    action: AuditAction.TerritoryKindCreated,
    congregationId,
    actorId,
    entityType: 'TerritoryKind',
    entityId: kind.id,
    metadata: { name: own.name, letter: own.letter, mode: input.mode },
  })
  return kind.key
}

/**
 * Saves a type of the congregation. No territory changes its number, so the letter stays once one has it, and the
 * survey goes on asking for an entrance it already found somewhere.
 */
export async function updateOwnKind(db: TransactionClient, who: Who, key: KindKey, input: OwnKindInput): Promise<void> {
  await lockKinds(db, who.congregationId)
  const kinds = await listTerritoryKinds(db, who.congregationId)
  const kind = kinds.find(each => each.key === key && !each.isBuiltIn)
  if (kind == null) throw new NotFoundError('TerritoryKind')

  const own = ownColumns(input)
  assertFree(
    kinds.filter(each => each.id !== kind.id),
    own,
  )
  const inKind = { congregationId: who.congregationId, kindId: kind.id }
  if (own.letter !== kind.letter && (await db.territory.count({ where: inKind })) > 0) {
    throw new ConflictError('territory_kind_letter_locked')
  }
  const surveyed = { congregationId: who.congregationId, territoryKindId: kind.id }
  if (!own.isSurveyed && (await db.buildingEntrance.count({ where: surveyed })) > 0) {
    throw new ConflictError('territory_kind_survey_in_use')
  }

  await saveKind(db, who, kind, input, {
    letter: own.letter,
    isSurveyed: own.isSurveyed,
    // Left as it was shown, a name from the message catalogue stays there, in the language of whoever reads it.
    name: kind.name == null && own.name === kindName(kind) ? null : own.name,
    entranceName:
      kind.entranceName == null && own.entranceName === surveyedEntranceName(kind) ? null : own.entranceName,
  })
}

/** Saves a built-in type: its name, its letter and what it surveys are the app's. */
export async function updateBuiltInKind(
  db: TransactionClient,
  who: Who,
  key: TerritoryKindKey,
  /** `isActive`: for the Phone type, the only one that can be turned off. */
  input: KindRules & { isActive?: boolean },
): Promise<void> {
  const { congregationId } = who
  await lockKinds(db, congregationId)
  const kind = (await listTerritoryKinds(db, congregationId)).find(each => each.key === key)
  if (kind == null) throw new NotFoundError('TerritoryKind')

  const switched =
    key === TerritoryKindKey.Phone &&
    input.isActive != null &&
    input.isActive !== (await getBoolSetting(db, TerritorySettingKey.TerritoryTypePhoneActive, congregationId))
  if (switched) {
    await setSetting(db, TerritorySettingKey.TerritoryTypePhoneActive, String(input.isActive), congregationId)
    await followPhoneTypeSwitch(db, who)
  }
  await saveKind(db, who, kind, input, {})
  // Last: an entry written before a refusal would stay in the log, for a change that never was.
  if (switched) {
    audit({
      action: AuditAction.TerritorySettingsUpdated,
      congregationId,
      actorId: who.actorId,
      metadata: { phoneActive: input.isActive },
    })
  }
}

type OwnColumns = Partial<Pick<TerritoryKind, 'name' | 'letter' | 'isSurveyed' | 'entranceName'>>

/** Writes everything at once: the database refuses a type made by entrance that has none, even in between. */
async function saveKind(db: TransactionClient, who: Who, kind: TerritoryKind, rules: KindRules, own: OwnColumns) {
  const { congregationId, actorId } = who
  const { mode, durationDays } = rules
  const byZoneNow = mode === 'Zone' && kind.mode !== 'Zone'
  if (byZoneNow) assertBaseMap()

  await db.territoryKind.update({
    where: { id_congregationId: { id: kind.id, congregationId } },
    data: { ...own, mode, durationDays },
  })
  await setKindAllowedRoles(db, kind.key, rules.allowedRoleIds, congregationId, actorId)
  if (byZoneNow) await followZonesEverywhere(db, { congregationId, actorId, only: [kind.key] })

  const about = { congregationId, actorId, entityType: 'TerritoryKind', entityId: kind.id }
  if (mode !== kind.mode) {
    audit({
      ...about,
      action: AuditAction.TerritoryKindModeChanged,
      metadata: { key: kind.key, mode: { from: kind.mode, to: mode } },
    })
  }
  const changes = changesBetween(kind, { ...own, durationDays })
  if (Object.keys(changes).length > 0) {
    audit({ ...about, action: AuditAction.TerritoryKindUpdated, metadata: { key: kind.key, ...changes } })
  }
}

function changesBetween(kind: TerritoryKind, next: Partial<TerritoryKind>) {
  return Object.fromEntries(
    Object.entries(next).flatMap(([field, to]) => {
      const from = kind[field as keyof TerritoryKind]
      return from === to ? [] : [[field, { from, to }]]
    }),
  )
}

function ownColumns(input: OwnKindInput) {
  const name = input.name.trim()
  if (name === '') throw new ValidationError('name', 'territory_kind_name_required')
  if (!KIND_LETTER.test(input.letter)) throw new ValidationError('letter', 'territory_kind_letter_invalid')
  const isSurveyed = input.mode === 'Entrance' || input.isSurveyed
  const entranceName = input.entranceName.trim()
  if (isSurveyed && entranceName === '') {
    throw new ValidationError('entranceName', 'territory_kind_entrance_name_required')
  }
  return { name, letter: input.letter, isSurveyed, entranceName: entranceName === '' ? null : entranceName }
}

/** The names compared are the ones read on screen, so in the reader's language for those the app gives. */
function assertFree(others: TerritoryKind[], { name, letter }: { name: string; letter: string }) {
  const same = (other: string) => stripDiacritics(other) === stripDiacritics(name)
  const taken = new Set(others.map(other => other.letter))
  const suggestion = freeKindLetter(letter, taken, name) ?? ''
  const refuse = (field: 'name' | 'letter', by: TerritoryKind) =>
    new KindTakenError(field, { key: by.key, name: by.name }, letter, suggestion)
  const named = others.find(other => same(kindName(other)) || same(kindNameOfOne(other)))
  if (named != null) throw refuse('name', named)
  const lettered = others.find(other => other.letter === letter)
  if (lettered != null) throw refuse('letter', lettered)
}

function assertBaseMap() {
  if (getMapTiles() == null) throw new NoBaseMapError()
}
