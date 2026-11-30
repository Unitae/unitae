import type JsZip from 'jszip'
import { isKindFieldType } from '~/features/events'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

// A restore's kind questions and event answers (archive 2.27; spec D15, D60). An older archive has neither file and
// restores none.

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

/**
 * Each archived question, re-pointed through the restored kinds: onto the kind's own question of the same name and
 * sort when it has one, created otherwise. A question of a kind that did not come back, or of a sort the app does not
 * know, is left out.
 */
export async function importKindFields(zip: JsZip, db: TransactionClient, idMap: EntityIdMap, congregationId: number) {
  const records = await readNdjsonFile<KindFieldRecord>(zip, 'event-kind-fields')
  if (records.length === 0) return
  const own = await db.eventKindField.findMany({
    where: { congregationId },
    select: { id: true, eventKindId: true, name: true, type: true },
  })
  for (const record of records) {
    const eventKindId = idMap.getOptional('programme-templates', record.eventKindId)
    if (eventKindId == null || !isKindFieldType(record.type)) continue
    const same = own.find(
      field => field.eventKindId === eventKindId && field.name === record.name && field.type === record.type,
    )
    const id =
      same?.id ??
      (
        await db.eventKindField.create({
          data: {
            eventKindId,
            name: record.name,
            type: record.type,
            options: record.options ?? [],
            order: record.order,
            showOnDocuments: record.showOnDocuments,
            congregationId,
          },
          select: { id: true },
        })
      ).id
    idMap.set('event-kind-fields', record.id, id)
  }
}

/** Each archived answer, through the restored event, question and member; one that cannot point anywhere is left out. */
export async function importEventFieldValues(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
) {
  const records = await readNdjsonFile<EventFieldValueRecord>(zip, 'event-field-values')
  for (const record of records) {
    const eventId = idMap.getOptional('events', record.eventId)
    const fieldId = idMap.getOptional('event-kind-fields', record.fieldId)
    const memberId = record.memberId == null ? null : idMap.getOptional('members', record.memberId)
    if (eventId == null || fieldId == null || (record.memberId != null && memberId == null)) continue
    const answer = { value: record.value ?? '', memberId }
    await db.eventFieldValue.upsert({
      where: { eventId_fieldId: { eventId, fieldId } },
      create: { eventId, fieldId, ...answer, congregationId },
      update: answer,
    })
  }
}
