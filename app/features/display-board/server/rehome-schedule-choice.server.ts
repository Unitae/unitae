import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import { readStoredProgrammeConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * A document moved onto deleted templates' schedules, with the names and keys it now carries for them (all its types
 * together): for the deletion's audit.
 */
export type RehomedDocument = { id: number; names: string[]; keys: string[] }

/**
 * Before schedule templates go (one deleted, or those only a deleted type suggests), the board documents choosing them
 * (6c) are moved onto their schedules as they stay: by their name on that type's meetings, or by their key when unnamed
 * (user, 2026-11-29: a document keeps showing them). Older documents need nothing: a schedule made without a template
 * already shows on them. Returns the documents rewritten.
 */
export async function rehomeScheduleTemplateChoice(
  db: TransactionClient,
  scheduleTemplateIds: number[],
  congregationId: number,
): Promise<RehomedDocument[]> {
  if (scheduleTemplateIds.length === 0) return []
  const going = (id: number) => scheduleTemplateIds.includes(id)
  const documents = await db.boardDynamicDocumentSettings.findMany({
    where: { congregationId, dynamicType: DynamicType.Programme },
    select: { id: true, dynamicConfig: true },
  })
  const choosing = documents.flatMap(document => {
    const read = readStoredProgrammeConfig(document.dynamicConfig)
    if (read?.shape !== 'schedules') return []
    return read.config.kinds.some(kind => kind.scheduleTemplateIds.some(going))
      ? [{ id: document.id, config: read.config }]
      : []
  })
  if (choosing.length === 0) return []
  const schedules = await db.schedule.findMany({
    where: { scheduleTemplateId: { in: scheduleTemplateIds }, congregationId },
    select: { name: true, key: true, scheduleTemplateId: true, event: { select: { templateId: true } } },
  })
  const rehomed: RehomedDocument[] = []
  for (const { id, config } of choosing) {
    const gained = { names: new Set<string>(), keys: new Set<string>() }
    const kinds = config.kinds.map(kind => {
      const chosenGoing = kind.scheduleTemplateIds.filter(going)
      if (chosenGoing.length === 0) return kind
      const ofKind = schedules.filter(
        schedule =>
          schedule.event.templateId === kind.kindId &&
          schedule.scheduleTemplateId != null &&
          chosenGoing.includes(schedule.scheduleTemplateId),
      )
      const names = ofKind.flatMap(schedule => (schedule.name == null ? [] : [schedule.name]))
      const keys = ofKind.flatMap(schedule => (schedule.name == null && schedule.key != null ? [schedule.key] : []))
      for (const name of names) gained.names.add(name)
      for (const key of keys) gained.keys.add(key)
      return {
        ...kind,
        scheduleTemplateIds: kind.scheduleTemplateIds.filter(each => !going(each)),
        scheduleNames: [...new Set([...kind.scheduleNames, ...names])],
        scheduleKeys: [...new Set([...kind.scheduleKeys, ...keys])],
      }
    })
    await db.boardDynamicDocumentSettings.update({
      where: { id_congregationId: { id, congregationId } },
      data: { dynamicConfig: { kinds } },
    })
    rehomed.push({ id, names: [...gained.names], keys: [...gained.keys] })
  }
  return rehomed
}
