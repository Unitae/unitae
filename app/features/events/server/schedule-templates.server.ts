import { followLinkedScheduleTemplate, rehomeScheduleTemplateChoice } from '~/features/display-board/index.server'
import { isSystemTemplate } from '~/features/events/model/event-template.type'
import {
  SCHEDULE_KINDS,
  SCHEDULE_ORDER,
  ScheduleKind,
  UNNAMED_SCHEDULE_KEY,
} from '~/features/events/model/schedule.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// A kind's schedule templates: a kind stands for the schedule templates it links, and each new item is
// filed in the first of its sort (ensureKindScheduleTemplate, the one creator). The lock keeps two writers from making the
// same one twice.

/**
 * Locks a template's row, the one creator of its schedule templates: every path that makes one of a kind's goes through
 * here, inside the caller's transaction (the order of every path that creates events of a template).
 */
async function lockTemplate(db: TransactionClient, templateId: number, congregationId: number) {
  await db.$queryRaw`SELECT "id" FROM "EventTemplate" WHERE "id" = ${templateId} AND "congregationId" = ${congregationId} FOR UPDATE`
}

/**
 * Makes the kind's schedule template of a sort, named after the type for a programme unless a name is given (none for a
 * duty: the catalogue names it), suggested by the type, its schedule joining the type's new events
 * (followLinkedScheduleTemplate). The only creator: the sync and the writers that file a new item both call it.
 */
export async function createKindScheduleTemplate(
  db: TransactionClient,
  template: { id: number; name: string },
  congregationId: number,
  kind: ScheduleKind,
  scheduleName?: string,
): Promise<number> {
  const name = kind === ScheduleKind.Programme ? (scheduleName ?? template.name) : null
  const created = await db.scheduleTemplate.create({
    data: {
      name,
      key: name == null ? UNNAMED_SCHEDULE_KEY[kind] : null,
      kind,
      congregationId,
      eventKinds: { create: { eventKindId: template.id, order: SCHEDULE_ORDER[kind], congregationId } },
    },
  })
  // Its schedule joins the type's new events: the board documents showing the type show it too. These rewrites
  // leave no audit, unlike « Utiliser » on the type's page.
  await followLinkedScheduleTemplate(db, template.id, created.id, congregationId)
  return created.id
}

/**
 * The schedule template a new item of the kind's sort is filed in: the type's first of the sort, made when missing
 * (through createKindScheduleTemplate). `scheduleName` names that template only when it is a programme template being
 * created here; an existing one keeps its name. Null for a type that holds no schedule templates of its own (a built-in
 * one).
 */
export async function ensureKindScheduleTemplate(
  db: TransactionClient,
  templateId: number,
  congregationId: number,
  kind: ScheduleKind,
  scheduleName?: string,
): Promise<number | null> {
  await lockTemplate(db, templateId, congregationId)
  const template = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    select: {
      key: true,
      name: true,
      scheduleTemplates: {
        orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
        select: { scheduleTemplate: { select: { id: true, kind: true } } },
      },
    },
  })
  if (!template || isSystemTemplate(template.key)) return null
  const existing = template.scheduleTemplates.find(link => link.scheduleTemplate.kind === kind)?.scheduleTemplate
  if (existing) return existing.id
  return createKindScheduleTemplate(db, { id: templateId, name: template.name }, congregationId, kind, scheduleName)
}

/** A kind's responsible of each scope, as an archive older than 2.21 holds them (its own rows, no schedule templates). */
export interface KindResponsibleRoles {
  programme: number | null
  service: number | null
}

/**
 * Writes a kind's archived responsibles onto its first schedule template of each sort, none for a scope without one.
 * It restores an archive whose kinds hold their responsibles alone (2.20 and older, which carries no
 * schedule templates), so restoring gives what migrating live data gave. The roles come from the archive, never from
 * rows of the kind.
 */
export async function applyKindResponsibles(
  db: TransactionClient,
  templateId: number,
  congregationId: number,
  roles: KindResponsibleRoles,
) {
  const kind = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    select: {
      scheduleTemplates: {
        orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
        select: { scheduleTemplate: { select: { id: true, kind: true, responsibleRoleId: true } } },
      },
    },
  })
  if (kind == null) return
  const roleOf = { [ScheduleKind.Programme]: roles.programme, [ScheduleKind.Duty]: roles.service }
  for (const sort of SCHEDULE_KINDS) {
    const first = kind.scheduleTemplates.find(link => link.scheduleTemplate.kind === sort)?.scheduleTemplate
    if (first == null) continue
    const roleId = roleOf[sort]
    if (first.responsibleRoleId === roleId) continue
    await db.scheduleTemplate.update({
      where: { id_congregationId: { id: first.id, congregationId } },
      data: { responsibleRoleId: roleId },
    })
  }
}

/**
 * Deletes the schedule templates only this template suggests: they go with it, every item in them first. A schedule
 * template another type uses stays, with its items. The board documents choosing the templates going
 * are moved onto their schedules first (rehomeScheduleTemplateChoice): returned, for the deletion's audit.
 */
export async function deleteTemplateScheduleTemplates(
  db: TransactionClient,
  templateId: number,
  congregationId: number,
) {
  const only = await db.scheduleTemplate.findMany({
    where: {
      congregationId,
      eventKinds: { some: { eventKindId: templateId }, every: { eventKindId: templateId } },
    },
    select: { id: true },
  })
  const ids = only.map(each => each.id)
  // The board documents choosing them keep showing their schedules, which stay.
  const boardDocuments = await rehomeScheduleTemplateChoice(db, ids, congregationId)
  if (ids.length > 0) {
    await db.templateItem.deleteMany({ where: { scheduleTemplateId: { in: ids }, congregationId } })
    await db.scheduleTemplate.deleteMany({ where: { id: { in: ids }, congregationId } })
  }
  return { boardDocuments }
}
