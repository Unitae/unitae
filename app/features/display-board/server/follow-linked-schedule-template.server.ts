import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import { readStoredProgrammeConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * A schedule template linked to a type (6c, user 2026-11-29): it adds its schedule to the type's new events, beside
 * theirs, never in place of one, and whoever answers for it removes what they don't want. So every document showing the
 * type gains the template and shows it too; its manager unticks it to hide it. Its keys, names and other templates
 * stay. Older documents need nothing: their types' schedules show without being chosen one by one (as far as a list of
 * duties templates allows). Returns the documents rewritten.
 */
export async function followLinkedScheduleTemplate(
  db: TransactionClient,
  kindId: number,
  scheduleTemplateId: number,
  congregationId: number,
): Promise<number[]> {
  const documents = await db.boardDynamicDocumentSettings.findMany({
    where: { congregationId, dynamicType: DynamicType.Programme },
    select: { id: true, dynamicConfig: true },
    orderBy: { id: 'asc' },
  })
  const followed: number[] = []
  for (const document of documents) {
    const read = readStoredProgrammeConfig(document.dynamicConfig)
    if (read?.shape !== 'schedules') continue
    const following = (kind: (typeof read.config.kinds)[number]) =>
      kind.kindId === kindId && !kind.scheduleTemplateIds.includes(scheduleTemplateId)
    if (!read.config.kinds.some(following)) continue
    const kinds = read.config.kinds.map(kind =>
      following(kind) ? { ...kind, scheduleTemplateIds: [...kind.scheduleTemplateIds, scheduleTemplateId] } : kind,
    )
    await db.boardDynamicDocumentSettings.update({
      where: { id_congregationId: { id: document.id, congregationId } },
      data: { dynamicConfig: { kinds } },
    })
    followed.push(document.id)
  }
  return followed
}
