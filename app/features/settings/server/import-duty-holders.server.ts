import type JsZip from 'jszip'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

// A duty's group or text holder, and whether a duty may take one (archive 2.28, spec D13, D61). The template and
// meeting services are restored through their old rows, which the triggers mirror into template items and items; these
// fields live on the mirrors alone, so they are written there once the services are in. An older archive carries none.

interface HolderKinds {
  allowsGroup?: boolean
  allowsText?: boolean
}

/** Whether a record says anything at all: an older archive's rows say nothing, and a row saying no is the default. */
const says = (record: HolderKinds & { assigneeGroupId?: number | null; assigneeText?: string | null }) =>
  record.allowsGroup === true ||
  record.allowsText === true ||
  record.assigneeGroupId != null ||
  (record.assigneeText != null && record.assigneeText !== '')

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

  const items = await readNdjsonFile<
    HolderKinds & {
      id: number
      assigneeId?: number | null
      assigneeGroupId?: number | null
      assigneeText?: string | null
    }
  >(zip, 'programme-service-role-assignments')
  for (const record of items) {
    const id = idMap.getOptional('programme-service-role-assignments', record.id)
    if (id == null || !says(record)) continue
    // One holder at most (Item_assignee_check): a person restored beside a group or a text keeps the duty.
    const unheld = record.assigneeId != null
    await db.item.updateMany({
      where: { legacyServiceId: id, congregationId },
      data: {
        allowsGroup: record.allowsGroup === true,
        allowsText: record.allowsText === true,
        assigneeGroupId: unheld ? null : idMap.getOptional('publisher-groups', record.assigneeGroupId),
        assigneeText: unheld || record.assigneeGroupId != null ? null : record.assigneeText || null,
      },
    })
  }
}
