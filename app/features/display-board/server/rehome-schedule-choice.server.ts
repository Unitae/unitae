import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import { readStoredProgrammeConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Before a schedule template goes, the board documents choosing it (6c) are moved onto its schedules as they stay: by
 * their name on that type's meetings, or by their key when unnamed (user, 2026-11-29: a document keeps showing them).
 * Older documents need nothing: a schedule made without a template already shows on them.
 */
export async function rehomeScheduleTemplateChoice(
  db: TransactionClient,
  scheduleTemplateId: number,
  congregationId: number,
): Promise<void> {
  const documents = await db.boardDynamicDocumentSettings.findMany({
    where: { congregationId, dynamicType: DynamicType.Programme },
    select: { id: true, dynamicConfig: true },
  })
  const choosing = documents.flatMap(document => {
    const read = readStoredProgrammeConfig(document.dynamicConfig)
    return read?.shape === 'schedules' &&
      read.config.kinds.some(kind => kind.scheduleTemplateIds.includes(scheduleTemplateId))
      ? [{ id: document.id, config: read.config }]
      : []
  })
  if (choosing.length === 0) return
  const schedules = await db.schedule.findMany({
    where: { scheduleTemplateId, congregationId },
    select: { name: true, key: true, event: { select: { templateId: true } } },
  })
  for (const { id, config } of choosing) {
    const kinds = config.kinds.map(kind => {
      if (!kind.scheduleTemplateIds.includes(scheduleTemplateId)) return kind
      const ofKind = schedules.filter(schedule => schedule.event.templateId === kind.kindId)
      const names = ofKind.flatMap(schedule => (schedule.name == null ? [] : [schedule.name]))
      const keys = ofKind.flatMap(schedule => (schedule.name == null && schedule.key != null ? [schedule.key] : []))
      return {
        ...kind,
        scheduleTemplateIds: kind.scheduleTemplateIds.filter(each => each !== scheduleTemplateId),
        scheduleNames: [...new Set([...kind.scheduleNames, ...names])],
        scheduleKeys: [...new Set([...kind.scheduleKeys, ...keys])],
      }
    })
    await db.boardDynamicDocumentSettings.update({
      where: { id_congregationId: { id, congregationId } },
      data: { dynamicConfig: { kinds } },
    })
  }
}
