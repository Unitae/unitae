import type JsZip from 'jszip'
import { ASSIGNEE_TEXT_MAX, cleanAssigneeText } from '~/features/events'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

// A duty's group or text holder, and whether a duty may take one (archive 2.28, spec D13, D61). The template and
// meeting services are restored through their old rows, which the triggers mirror into template items and items; these
// fields live on the mirrors alone, so they are written there once the services are in. An older archive carries none.
// A restore keeps what the app would save, by the same rules (assignServiceGroup, assignServiceText): a group or a
// text only on a duty that allows it, a group that came back, a text cleaned as the form cleans it (cut to the
// longest length, never refused, so a long one survives). Whatever else is left out, named in one log line; a bad row
// never stops the import.

const logger = createLogger('import-duty-holders')

interface HolderKinds {
  allowsGroup?: unknown
  allowsText?: unknown
}

type ItemRecord = HolderKinds & {
  id: number
  assigneeId?: number | null
  assigneeGroupId?: number | null
  assigneeText?: unknown
}

/** Whether a record says anything at all: an older archive's rows say nothing, and a row saying no is the default. */
const says = (record: HolderKinds & { assigneeGroupId?: number | null; assigneeText?: unknown }) =>
  record.allowsGroup === true ||
  record.allowsText === true ||
  record.assigneeGroupId != null ||
  (record.assigneeText != null && record.assigneeText !== '')

/** The text as the form would keep it, cut to the longest length. */
function restoredText(value: unknown): string | null {
  const cleaned = cleanAssigneeText(value)
  return cleaned == null ? null : cleaned.slice(0, ASSIGNEE_TEXT_MAX).trim() || null
}

export async function importDutyHolders(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const templates = await readNdjsonFile<HolderKinds & { id: number }>(zip, 'programme-template-service-roles')
  for (const record of templates) {
    const id = idMap.getOptional('programme-template-service-roles', record.id)
    if (id == null || !says(record)) continue
    await db.templateItem.updateMany({
      where: { legacyServiceId: id, congregationId },
      data: { allowsGroup: record.allowsGroup === true, allowsText: record.allowsText === true },
    })
  }

  const skipped: { id: number; why: string }[] = []
  const items = await readNdjsonFile<ItemRecord>(zip, 'programme-service-role-assignments')
  for (const record of items) {
    const id = idMap.getOptional('programme-service-role-assignments', record.id)
    if (id == null || !says(record)) continue
    const allowsGroup = record.allowsGroup === true
    const allowsText = record.allowsText === true
    const { assigneeGroupId, assigneeText, why } = holderOf(record, allowsGroup, allowsText, idMap)
    if (why != null) skipped.push({ id: record.id, why })
    await db.item.updateMany({
      where: { legacyServiceId: id, congregationId },
      data: { allowsGroup, allowsText, assigneeGroupId, assigneeText },
    })
  }
  if (skipped.length > 0) {
    logger.warn(`Left out ${skipped.length} duty holder(s) the app would not save`, { congregationId, skipped })
  }
}

/**
 * The group or text a restored duty keeps, and why one was left out. One holder at most (Item_assignee_check): a
 * person restored beside a group or a text keeps the duty.
 */
function holderOf(record: ItemRecord, allowsGroup: boolean, allowsText: boolean, idMap: EntityIdMap) {
  const none = { assigneeGroupId: null, assigneeText: null }
  const personNamed = record.assigneeId != null
  if (record.assigneeGroupId != null) {
    if (personNamed) return { ...none, why: 'group beside a person' }
    if (!allowsGroup) return { ...none, why: 'group on a duty that does not allow one' }
    const groupId = idMap.getOptional('publisher-groups', record.assigneeGroupId)
    if (groupId == null) return { ...none, why: 'group that did not come back' }
    return { assigneeGroupId: groupId, assigneeText: null, why: null }
  }
  if (record.assigneeText == null || record.assigneeText === '') return { ...none, why: null }
  if (personNamed) return { ...none, why: 'text beside a person' }
  if (!allowsText) return { ...none, why: 'text on a duty that does not allow one' }
  const text = restoredText(record.assigneeText)
  if (text == null) return { ...none, why: 'blank or non-text value' }
  return { assigneeGroupId: null, assigneeText: text, why: null }
}
