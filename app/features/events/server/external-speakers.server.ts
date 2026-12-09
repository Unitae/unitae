import { normalizeSpeakerName, tidyCongregationName } from '~/features/events/model/speaker-congregation-name'
import { PART_ITEMS } from '~/features/events/server/item-projection.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { ConflictError, NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// Writes to the external speakers. Reads (the directory, a speaker's sheet, the assign-panel options) live in
// external-speakers.queries.ts. An anonymised speaker (« supprimé définitivement ») is out of reach of every write.

export interface ExternalSpeakerInput {
  name: string
  /** Null for the legacy speakers with no congregation (« à compléter »). */
  speakerCongregationId: number | null
  phone: string
  phone2: string
  email: string
  email2: string
  talks: number[]
  notes: string
}

/** Thrown when the name is another spelling of a speaker already in the same congregation. */
export class DuplicateExternalSpeakerError extends ConflictError {
  constructor(readonly existingId: number) {
    super('External speaker already exists for this congregation')
  }
}

/** Talk outline numbers as stored: positive whole numbers, each once, ascending. */
export function tidyTalks(talks: number[]): number[] {
  return [...new Set(talks.filter(talk => Number.isInteger(talk) && talk > 0))].sort((a, b) => a - b)
}

function blankToNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * The congregation the speaker joins, checked against the tenant. The old free-text column is not written here: it
 * only holds the name of a speaker with no congregation, so a linked speaker's copy would go stale.
 */
async function resolveCongregation(
  db: TransactionClient,
  congregationId: number,
  speakerCongregationId: number | null,
) {
  if (speakerCongregationId == null) return { speakerCongregationId: null, name: '' }
  const target = await db.speakerCongregation.findFirst({
    where: { id: speakerCongregationId, congregationId },
    select: { id: true, name: true },
  })
  if (!target) throw new NotFoundError('SpeakerCongregation', speakerCongregationId)
  return { speakerCongregationId: target.id, name: target.name }
}

/** A speaker taken out of its congregation must not keep the name it had there on the text column. */
function clearedTextOnUnlink(was: number | null, now: number | null): { congregationName?: string } {
  return was != null && now == null ? { congregationName: '' } : {}
}

async function assertNotDuplicate(
  db: TransactionClient,
  congregationId: number,
  speakerCongregationId: number | null,
  name: string,
  exceptId?: number,
) {
  const key = normalizeSpeakerName(name)
  const neighbours = await db.externalSpeaker.findMany({
    where: { congregationId, speakerCongregationId, anonymizedAt: null },
    select: { id: true, name: true },
  })
  const clash = neighbours.find(other => other.id !== exceptId && normalizeSpeakerName(other.name) === key)
  if (clash) throw new DuplicateExternalSpeakerError(clash.id)
}

function speakerFields(input: ExternalSpeakerInput) {
  return {
    name: tidyCongregationName(input.name),
    phone: blankToNull(input.phone),
    phone2: blankToNull(input.phone2),
    email: blankToNull(input.email),
    email2: blankToNull(input.email2),
    talks: tidyTalks(input.talks),
    notes: blankToNull(input.notes),
  }
}

export async function createExternalSpeaker(
  db: TransactionClient,
  congregationId: number,
  actorId: number,
  input: ExternalSpeakerInput,
) {
  const link = await resolveCongregation(db, congregationId, input.speakerCongregationId)
  const fields = speakerFields(input)
  await assertNotDuplicate(db, congregationId, link.speakerCongregationId, fields.name)

  const speaker = await db.externalSpeaker.create({
    data: { ...fields, speakerCongregationId: link.speakerCongregationId, congregationId },
  })

  audit({
    action: AuditAction.ExternalSpeakerCreated,
    congregationId,
    actorId,
    entityType: 'ExternalSpeaker',
    entityId: speaker.id,
    metadata: { name: speaker.name, congregationName: link.name },
  })
  return speaker
}

async function findLiveSpeaker(db: TransactionClient, id: number, congregationId: number) {
  const speaker = await db.externalSpeaker.findFirst({
    where: { id, congregationId, anonymizedAt: null },
    select: { id: true, name: true, archivedAt: true, speakerCongregationId: true },
  })
  if (!speaker) throw new NotFoundError('ExternalSpeaker', id)
  return speaker
}

export async function updateExternalSpeaker(
  db: TransactionClient,
  id: number,
  congregationId: number,
  actorId: number,
  input: ExternalSpeakerInput,
) {
  const current = await findLiveSpeaker(db, id, congregationId)
  const link = await resolveCongregation(db, congregationId, input.speakerCongregationId)
  const fields = speakerFields(input)
  await assertNotDuplicate(db, congregationId, link.speakerCongregationId, fields.name, id)

  const speaker = await db.externalSpeaker.update({
    where: { id_congregationId: { id, congregationId } },
    data: {
      ...fields,
      speakerCongregationId: link.speakerCongregationId,
      ...clearedTextOnUnlink(current.speakerCongregationId, link.speakerCongregationId),
    },
  })

  audit({
    action: AuditAction.ExternalSpeakerUpdated,
    congregationId,
    actorId,
    entityType: 'ExternalSpeaker',
    entityId: speaker.id,
    metadata: { name: speaker.name, congregationName: link.name },
  })
  return speaker
}

/** « Retirer de la liste »: no longer offered in programmes. Visits and talks already planned stay. */
export async function retireExternalSpeaker(
  db: TransactionClient,
  id: number,
  congregationId: number,
  actorId: number,
) {
  await findLiveSpeaker(db, id, congregationId)
  const speaker = await db.externalSpeaker.update({
    where: { id_congregationId: { id, congregationId } },
    data: { archivedAt: new Date() },
  })
  audit({
    action: AuditAction.ExternalSpeakerArchived,
    congregationId,
    actorId,
    entityType: 'ExternalSpeaker',
    entityId: id,
  })
  return speaker
}

/** « Remettre sur la liste ». */
export async function restoreExternalSpeaker(
  db: TransactionClient,
  id: number,
  congregationId: number,
  actorId: number,
) {
  await findLiveSpeaker(db, id, congregationId)
  const speaker = await db.externalSpeaker.update({
    where: { id_congregationId: { id, congregationId } },
    data: { archivedAt: null },
  })
  audit({
    action: AuditAction.ExternalSpeakerUnarchived,
    congregationId,
    actorId,
    entityType: 'ExternalSpeaker',
    entityId: id,
  })
  return speaker
}

/**
 * « Supprimer définitivement », for a retired speaker only. The talks still planned are freed (the part goes back to
 * « à pourvoir »); name, contact, talks and notes are erased; the row stays, so past programmes read « Orateur
 * extérieur · <congregation> » rather than an empty slot.
 */
export async function deleteExternalSpeaker(
  db: TransactionClient,
  id: number,
  congregationId: number,
  actorId: number,
) {
  const speaker = await findLiveSpeaker(db, id, congregationId)
  if (speaker.archivedAt == null) throw new ConflictError('Retire the speaker from the list before deleting it')

  const now = new Date()
  // The talks still planned, in whichever room (parallel rooms the writers write a part's people on its rows alone).
  const planned = { congregationId, externalSpeakerId: id, item: { event: { startDate: { gte: now } }, ...PART_ITEMS } }
  const freedItems = [
    ...new Set((await db.itemRoom.findMany({ where: planned, select: { itemId: true } })).map(row => row.itemId)),
  ]
  const freed = await db.itemRoom.updateMany({ where: planned, data: { externalSpeakerId: null } })
  if (freedItems.length > 0) {
    await db.item.updateMany({ where: { id: { in: freedItems }, congregationId }, data: { updatedAt: new Date() } })
  }
  // The talks given, in any room: parallel rooms the writers write a part's people on its rows alone (an item's own column may
  // still name a speaker freed since).
  const pastParts = await db.item.count({
    where: { congregationId, ...PART_ITEMS, rooms: { some: { externalSpeakerId: id } } },
  })

  await db.externalSpeaker.update({
    where: { id_congregationId: { id, congregationId } },
    data: {
      name: '',
      congregationName: '',
      phone: null,
      phone2: null,
      email: null,
      email2: null,
      notes: null,
      talks: [],
      anonymizedAt: now,
    },
  })

  audit({
    action: AuditAction.ExternalSpeakerDeleted,
    congregationId,
    actorId,
    entityType: 'ExternalSpeaker',
    entityId: id,
    metadata: { freedParts: freed.count, pastParts },
  })
  return { freedParts: freed.count, pastParts }
}
