import type JsZip from 'jszip'
import {
  checkTextAnswer,
  cleanOptions,
  FIELD_NAME_MAX,
  isKindFieldType,
  isSystemTemplate,
  type KindFieldType,
  normalisedLine,
} from '~/features/events'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

// A restore's kind questions and event answers (archive 2.27; spec D15, D60). An older archive has neither file and
// restores none. Each row is held to the checks the forms apply; one that fails them is left out and logged.

const logger = createLogger('import-kind-fields')

interface KindFieldRecord {
  id: number
  eventKindId: number
  name: string
  type: string
  options: string[]
  order: number
  showOnDocuments: boolean
}

interface EventFieldValueRecord {
  eventId: number
  fieldId: number
  value: string
  memberId: number | null
}

type Question = { id: number; eventKindId: number; type: KindFieldType; options: string[] }

/** The question as the form would save it, or null when the form would refuse it. */
function cleanQuestion(record: KindFieldRecord) {
  if (!isKindFieldType(record.type)) return null
  const name = normalisedLine(String(record.name ?? ''))
    .slice(0, FIELD_NAME_MAX)
    .trim()
  const options = record.type === 'choice' ? cleanOptions(Array.isArray(record.options) ? record.options : []) : []
  if (name.length === 0 || (record.type === 'choice' && options.length === 0)) return null
  return { name, type: record.type, options }
}

/**
 * Each archived question, re-pointed through the restored kinds: onto the kind's own question of the same name and
 * sort when it has one, created otherwise. A question of a kind that did not come back or is built in, of a sort the
 * app does not know, without a name, or a choice without options, is left out.
 */
export async function importKindFields(zip: JsZip, db: TransactionClient, idMap: EntityIdMap, congregationId: number) {
  const records = await readNdjsonFile<KindFieldRecord>(zip, 'event-kind-fields')
  if (records.length === 0) return
  const [kinds, own] = await Promise.all([
    db.eventTemplate.findMany({ where: { congregationId }, select: { id: true, key: true } }),
    db.eventKindField.findMany({
      where: { congregationId },
      select: { id: true, eventKindId: true, name: true, type: true },
    }),
  ])
  const skipped: number[] = []
  for (const record of records) {
    const eventKindId = idMap.getOptional('programme-templates', record.eventKindId)
    if (eventKindId == null || !isKindFieldType(record.type)) continue
    const kind = kinds.find(each => each.id === eventKindId)
    const clean = cleanQuestion(record)
    if (kind == null || isSystemTemplate(kind.key) || clean == null) {
      skipped.push(record.id)
      continue
    }
    const same = own.find(
      field => field.eventKindId === eventKindId && field.name === clean.name && field.type === clean.type,
    )
    const id =
      same?.id ??
      (
        await db.eventKindField.create({
          data: {
            eventKindId,
            ...clean,
            order: record.order,
            showOnDocuments: record.showOnDocuments,
            congregationId,
          },
          select: { id: true },
        })
      ).id
    idMap.set('event-kind-fields', record.id, id)
  }
  if (skipped.length > 0) {
    logger.warn(`Skipped ${skipped.length} question(s) the form would refuse`, { congregationId, ids: skipped })
  }
}

/** The answer as the form would save it, or null when the form would refuse it. */
function cleanAnswer(question: Question, record: EventFieldValueRecord, memberId: number | null) {
  if (question.type === 'person') return memberId == null ? null : { value: '', memberId }
  const checked = checkTextAnswer(question.type, question.options, String(record.value ?? ''))
  return checked.ok && checked.value != null ? { value: checked.value, memberId: null } : null
}

/**
 * Each archived answer, through the restored event, question and member; one that cannot point anywhere is left out,
 * and so is one to a question of another kind than its event's, or one the form would refuse.
 */
export async function importEventFieldValues(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
) {
  const records = await readNdjsonFile<EventFieldValueRecord>(zip, 'event-field-values')
  if (records.length === 0) return
  const [questions, events] = await Promise.all([
    db.eventKindField.findMany({
      where: { congregationId },
      select: { id: true, eventKindId: true, type: true, options: true },
    }),
    db.event.findMany({ where: { congregationId }, select: { id: true, templateId: true } }),
  ])
  const skipped: [number, number][] = []
  for (const record of records) {
    const eventId = idMap.getOptional('events', record.eventId)
    const fieldId = idMap.getOptional('event-kind-fields', record.fieldId)
    const memberId = record.memberId == null ? null : idMap.getOptional('members', record.memberId)
    if (eventId == null || fieldId == null || (record.memberId != null && memberId == null)) continue
    const question = questions.find(each => each.id === fieldId) as Question | undefined
    const event = events.find(each => each.id === eventId)
    const answer =
      question == null || event?.templateId !== question.eventKindId ? null : cleanAnswer(question, record, memberId)
    if (answer == null) {
      skipped.push([record.eventId, record.fieldId])
      continue
    }
    await db.eventFieldValue.upsert({
      where: { eventId_fieldId: { eventId, fieldId } },
      create: { eventId, fieldId, ...answer, congregationId },
      update: answer,
    })
  }
  if (skipped.length > 0) {
    logger.warn(`Skipped ${skipped.length} answer(s) the form would refuse`, { congregationId, answers: skipped })
  }
}
