import type JsZip from 'jszip'
import { ScheduleKind } from '~/features/events'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

// Which schedule templates each kind suggests, from archive 2.21 (import-schedules.server.ts restores the rest).

interface KindScheduleTemplateRecord {
  eventKindId: number
  scheduleTemplateId: number
  order: number
  /** From archive 2.30 on (D59): its duties filled in the event form. Never on a programme template (D38). */
  inForm?: boolean
}

type InFormOf = Map<string, { eventKindId: number; scheduleTemplateId: number; inForm: boolean }>

/**
 * « Dans le formulaire » (D59) of the congregation's own duties links the archive's merge into: in the form when any
 * archived link merged into it was, in whatever order they come. A 2.30 archive says it; an older one, or a programme link,
 * leaves the congregation's own link as it is.
 */
function mergeInForm(
  inFormOf: InFormOf,
  link: { eventKindId: number; inForm?: boolean },
  own: { id: number; kind: string },
) {
  if (link.inForm === undefined || own.kind !== ScheduleKind.Duty) return
  const key = `${String(link.eventKindId)}:${String(own.id)}`
  const inForm = (inFormOf.get(key)?.inForm ?? false) || link.inForm === true
  inFormOf.set(key, { eventKindId: link.eventKindId, scheduleTemplateId: own.id, inForm })
}

async function writeInForm(db: TransactionClient, inFormOf: InFormOf, congregationId: number) {
  for (const { eventKindId, scheduleTemplateId, inForm } of inFormOf.values()) {
    await db.eventKindScheduleTemplate.updateMany({
      where: { eventKindId, scheduleTemplateId, congregationId },
      data: { inForm },
    })
  }
}

/**
 * After the templates and the schedule templates; a link whose either end did not come is left out. A template the
 * restore matched to one the congregation has (by its key) may already have a schedule template of that kind: the
 * archive's merges into it rather than standing beside it, since a template has one of each kind until the readers move
 * over. Answers the templates merged into, which settleImportedSchedules brings up to date.
 */
export async function importKindScheduleTemplates(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<number[]> {
  const records = await readNdjsonFile<KindScheduleTemplateRecord>(zip, 'kind-schedule-templates')
  const resolved = records.flatMap(record => {
    const eventKindId = idMap.getOptional('programme-templates', record.eventKindId)
    const scheduleTemplateId = idMap.getOptional('schedule-templates', record.scheduleTemplateId)
    return eventKindId == null || scheduleTemplateId == null
      ? []
      : [{ ...record, eventKindId, scheduleTemplateId, archived: record.scheduleTemplateId }]
  })
  if (resolved.length === 0) return []

  // The links already there are the congregation's own: every schedule template this restore made is unlinked yet.
  const present = await db.eventKindScheduleTemplate.findMany({
    where: { congregationId, eventKindId: { in: [...new Set(resolved.map(link => link.eventKindId))] } },
    select: { eventKindId: true, scheduleTemplate: { select: { id: true, kind: true } } },
    orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
  })
  const kinds = new Map(
    (
      await db.scheduleTemplate.findMany({
        where: { congregationId, id: { in: resolved.map(link => link.scheduleTemplateId) } },
        select: { id: true, kind: true, name: true, responsibleRoleId: true },
      })
    ).map(row => [row.id, row]),
  )
  const merged = new Set<number>()
  const replaced = new Set<number>()
  const renamed = new Set<number>()
  const inFormOf: InFormOf = new Map()
  const links: {
    eventKindId: number
    scheduleTemplateId: number
    order: number
    inForm: boolean
    congregationId: number
  }[] = []
  for (const link of resolved) {
    const archived = kinds.get(link.scheduleTemplateId)
    const own = present.find(
      row => row.eventKindId === link.eventKindId && row.scheduleTemplate.kind === archived?.kind,
    )
    if (own) {
      // Its name is Réglages' since 6a-1b, which the kind's derivation no longer writes: the archive's name wins. So does
      // its responsible, which a pre-upgrade archive's duties held without a services row: writeInheritedServiceResponsibles
      // reads it there (the congregation's own role says nothing about the archive).
      const carried = {
        ...(archived?.name != null && { name: archived.name }),
        ...(archived?.responsibleRoleId != null && { responsibleRoleId: archived.responsibleRoleId }),
      }
      if (Object.keys(carried).length > 0 && !renamed.has(own.scheduleTemplate.id)) {
        await db.scheduleTemplate.update({
          where: { id_congregationId: { id: own.scheduleTemplate.id, congregationId } },
          data: carried,
        })
        renamed.add(own.scheduleTemplate.id)
      }
      idMap.set('schedule-templates', link.archived, own.scheduleTemplate.id)
      mergeInForm(inFormOf, link, own.scheduleTemplate)
      replaced.add(link.scheduleTemplateId)
      merged.add(link.eventKindId)
    } else {
      links.push({
        eventKindId: link.eventKindId,
        scheduleTemplateId: link.scheduleTemplateId,
        order: link.order,
        inForm: link.inForm === true && archived?.kind === ScheduleKind.Duty,
        congregationId,
      })
    }
  }
  if (links.length > 0) await db.eventKindScheduleTemplate.createMany({ data: links, skipDuplicates: true })
  await writeInForm(db, inFormOf, congregationId)
  // Made from the archive a moment ago, nothing points at them yet: the ones merged away go.
  if (replaced.size > 0) await db.scheduleTemplate.deleteMany({ where: { congregationId, id: { in: [...replaced] } } })
  return [...merged]
}
