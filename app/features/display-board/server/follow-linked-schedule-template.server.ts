import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import { readStoredProgrammeConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { type ScheduleKind, UNNAMED_SCHEDULE_KEY } from '~/features/events'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * A type comes to suggest its first schedule template of a sort (6c, user 2026-11-29: automatic); its callers check it is
 * the first, since the first takes over what the unnamed key stood for, and a later one is a schedule of its own no key
 * ever chose. Until then its meetings got unnamed schedules of that sort, which a document chose by key; from now on
 * they get the template's, which no key matches. So every
 * document choosing the type's unnamed schedules of that sort gains the template, and keeps the key for the meetings
 * made before. Older documents need nothing: their types' schedules show without being chosen one by one (as far as a
 * list of duties templates allows, a list the new template's meetings were never in). Returns the documents rewritten.
 */
export async function followLinkedScheduleTemplate(
  db: TransactionClient,
  kindId: number,
  scheduleTemplate: { id: number; kind: ScheduleKind },
  congregationId: number,
): Promise<number[]> {
  const key = UNNAMED_SCHEDULE_KEY[scheduleTemplate.kind]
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
      kind.kindId === kindId &&
      kind.scheduleKeys.includes(key) &&
      !kind.scheduleTemplateIds.includes(scheduleTemplate.id)
    if (!read.config.kinds.some(following)) continue
    const kinds = read.config.kinds.map(kind =>
      following(kind) ? { ...kind, scheduleTemplateIds: [...kind.scheduleTemplateIds, scheduleTemplate.id] } : kind,
    )
    await db.boardDynamicDocumentSettings.update({
      where: { id_congregationId: { id: document.id, congregationId } },
      data: { dynamicConfig: { kinds } },
    })
    followed.push(document.id)
  }
  return followed
}
