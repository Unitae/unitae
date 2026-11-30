import { isSystemTemplate } from '~/features/events/model/event-template.type'
import {
  cleanOptions,
  FIELD_NAME_MAX,
  isKindFieldType,
  isOptionTooLong,
  type KindFieldType,
  normalisedLine,
} from '~/features/events/model/kind-field.type'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// An event kind's questions (spec D15, D59, D60), set in Réglages › Types d'évènement by its managers and its own
// responsible (D70, the route checks canEditKindSettings). Each change is logged on the kind.

export type KindFieldRefusal = 'name' | 'type' | 'options' | 'option' | 'system' | 'stale'
type Outcome = { ok: true } | { ok: false; reason: KindFieldRefusal }

export interface KindFieldInput {
  name: string
  type: KindFieldType
  options?: string[]
  showOnDocuments?: boolean
}

async function logged(
  db: TransactionClient,
  kindId: number,
  congregationId: number,
  actorId: number,
  metadata: Record<string, unknown>,
) {
  await auditInTransaction(db, {
    action: AuditAction.TemplateFieldsChanged,
    congregationId,
    actorId,
    entityType: 'EventTemplate',
    entityId: kindId,
    metadata,
  })
}

/** A name and options as stored, or why they are refused. */
function checked(
  name: string,
  type: KindFieldType,
  options: readonly string[] | undefined,
): { name: string; options: string[] } | KindFieldRefusal {
  const clean = normalisedLine(name).slice(0, FIELD_NAME_MAX).trim()
  if (clean.length === 0) return 'name'
  if (!isKindFieldType(type)) return 'type'
  const kept = type === 'choice' ? cleanOptions(options ?? []) : []
  if (type === 'choice' && kept.length === 0) return 'options'
  if (kept.some(isOptionTooLong)) return 'option'
  return { name: clean, options: kept }
}

/** Adds a question after the kind's others. Null for a kind of another congregation; a built-in kind takes none. */
export async function createKindField(
  db: TransactionClient,
  kindId: number,
  input: KindFieldInput,
  congregationId: number,
  actorId: number,
): Promise<Outcome | null> {
  const kind = await db.eventTemplate.findFirst({ where: { id: kindId, congregationId }, select: { key: true } })
  if (kind == null) return null
  if (isSystemTemplate(kind.key)) return { ok: false, reason: 'system' }
  const valid = checked(input.name, input.type, input.options)
  if (typeof valid === 'string') return { ok: false, reason: valid }
  const last = await db.eventKindField.aggregate({
    where: { eventKindId: kindId, congregationId },
    _max: { order: true },
  })
  const field = await db.eventKindField.create({
    data: {
      eventKindId: kindId,
      name: valid.name,
      type: input.type,
      options: valid.options,
      order: (last._max.order ?? -1) + 1,
      showOnDocuments: input.showOnDocuments ?? true,
      congregationId,
    },
    select: { id: true },
  })
  await logged(db, kindId, congregationId, actorId, { added: { id: field.id, name: valid.name, type: input.type } })
  return { ok: true }
}

/**
 * Changes one of the kind's questions: its name, options or whether documents show it; its type stays. Null for a kind
 * of another congregation; a question that is not the kind's (removed meanwhile, or another kind's) reads as stale.
 */
export async function updateKindField(
  db: TransactionClient,
  kindId: number,
  fieldId: number,
  change: { name?: string; options?: string[]; showOnDocuments?: boolean },
  congregationId: number,
  actorId: number,
): Promise<Outcome | null> {
  if (!(await kindExists(db, kindId, congregationId))) return null
  // That kind's question only: the route checked the right on the kind named, never on another kind's question.
  const field = await db.eventKindField.findFirst({
    where: { id: fieldId, eventKindId: kindId, congregationId },
    select: { eventKindId: true, name: true, type: true, options: true, showOnDocuments: true },
  })
  if (field == null) return { ok: false, reason: 'stale' }
  const type = field.type as KindFieldType
  const valid = checked(change.name ?? field.name, type, change.options ?? field.options)
  if (typeof valid === 'string') return { ok: false, reason: valid }
  const showOnDocuments = change.showOnDocuments ?? field.showOnDocuments
  const same =
    valid.name === field.name &&
    valid.options.join('\u0000') === field.options.join('\u0000') &&
    showOnDocuments === field.showOnDocuments
  if (same) return { ok: true }
  await db.eventKindField.update({
    where: { id_congregationId: { id: fieldId, congregationId } },
    data: { name: valid.name, options: valid.options, showOnDocuments },
  })
  await logged(db, field.eventKindId, congregationId, actorId, { changed: { id: fieldId, name: valid.name } })
  return { ok: true }
}

/** Removes one of the kind's questions, and every event's answer to it; null and stale as updateKindField. */
export async function deleteKindField(
  db: TransactionClient,
  kindId: number,
  fieldId: number,
  congregationId: number,
  actorId: number,
): Promise<Outcome | null> {
  if (!(await kindExists(db, kindId, congregationId))) return null
  const field = await db.eventKindField.findFirst({
    where: { id: fieldId, eventKindId: kindId, congregationId },
    select: { eventKindId: true, name: true },
  })
  if (field == null) return { ok: false, reason: 'stale' }
  const answers = await db.eventFieldValue.count({ where: { fieldId, congregationId } })
  await db.eventKindField.delete({ where: { id_congregationId: { id: fieldId, congregationId } } })
  await logged(db, field.eventKindId, congregationId, actorId, { removed: { id: fieldId, name: field.name, answers } })
  return { ok: true }
}

/** Puts the kind's questions in the order given: every one of them, once; a list that changed meanwhile is refused. */
export async function orderKindFields(
  db: TransactionClient,
  kindId: number,
  fieldIds: number[],
  congregationId: number,
  actorId: number,
): Promise<Outcome | null> {
  const kind = await db.eventTemplate.findFirst({ where: { id: kindId, congregationId }, select: { id: true } })
  if (kind == null) return null
  const current = await db.eventKindField.findMany({
    where: { eventKindId: kindId, congregationId },
    select: { id: true },
  })
  const known = new Set(current.map(field => field.id))
  const sent = new Set(fieldIds)
  if (sent.size !== fieldIds.length || sent.size !== known.size || !fieldIds.every(id => known.has(id))) {
    return { ok: false, reason: 'stale' }
  }
  for (const [order, id] of fieldIds.entries()) {
    await db.eventKindField.update({ where: { id_congregationId: { id, congregationId } }, data: { order } })
  }
  await logged(db, kindId, congregationId, actorId, { ordered: fieldIds })
  return { ok: true }
}

async function kindExists(db: TransactionClient, kindId: number, congregationId: number) {
  return (await db.eventTemplate.findFirst({ where: { id: kindId, congregationId }, select: { id: true } })) != null
}
