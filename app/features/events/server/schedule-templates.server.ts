import { followLinkedScheduleTemplate, rehomeScheduleTemplateChoice } from '~/features/display-board/index.server'
import { isSystemTemplate } from '~/features/events/model/event-template.type'
import {
  SCHEDULE_KINDS,
  SCHEDULE_ORDER,
  ScheduleKind,
  UNNAMED_SCHEDULE_KEY,
} from '~/features/events/model/schedule.type'
import { TEMPLATE_PART_ITEMS, TEMPLATE_SERVICE_ITEMS } from '~/features/events/server/template-item-reads.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// A template's schedule templates, and where its items sit in them (plan 9c). The rule is the add_schedules migration's,
// for one template: keep the two in step. The sync makes and keeps up to date one schedule template of each kind, the
// type's first of it; a type may use more duties templates since 6b-2 (« Utiliser » on its page): the sync never makes or
// renames those, though it moves the type's own items into its first template of their kind. The lock below keeps two
// syncs (or a writer filing a new item) from making the same one twice.

/** The kind's rows of a sort: its items, by the sort the schedule template they sit in gives (template-item-reads). */
const SORT_ITEMS: Record<ScheduleKind, typeof TEMPLATE_PART_ITEMS | typeof TEMPLATE_SERVICE_ITEMS> = {
  [ScheduleKind.Programme]: TEMPLATE_PART_ITEMS,
  [ScheduleKind.Duty]: TEMPLATE_SERVICE_ITEMS,
}

/**
 * Locks a template's row, the one creator of its schedule templates: every path that makes one of a kind's goes through
 * here, inside the caller's transaction (the order of every path that creates events of a template).
 */
async function lockTemplate(db: TransactionClient, templateId: number, congregationId: number) {
  await db.$queryRaw`SELECT "id" FROM "EventTemplate" WHERE "id" = ${templateId} AND "congregationId" = ${congregationId} FOR UPDATE`
}

/**
 * Makes the kind's schedule template of a sort, named after the type for a programme (none for a duty: the catalogue
 * names it), suggested by the type, its schedule joining the type's new events (followLinkedScheduleTemplate). The only
 * creator: the sync and the writers that file a new item both call it.
 */
export async function createKindScheduleTemplate(
  db: TransactionClient,
  template: { id: number; name: string },
  congregationId: number,
  kind: ScheduleKind,
): Promise<number> {
  const name = kind === ScheduleKind.Programme ? template.name : null
  const created = await db.scheduleTemplate.create({
    data: {
      name,
      key: name == null ? UNNAMED_SCHEDULE_KEY[kind] : null,
      kind,
      congregationId,
      eventKinds: { create: { eventKindId: template.id, order: SCHEDULE_ORDER[kind], congregationId } },
    },
  })
  // Its schedule joins the type's new events: the board documents showing the type show it too (6c). These rewrites
  // leave no audit, unlike « Utiliser » on the type's page.
  await followLinkedScheduleTemplate(db, template.id, created.id, congregationId)
  return created.id
}

/**
 * The schedule template a new item of the kind's sort is filed in: the type's first of the sort, made when missing
 * (through createKindScheduleTemplate). Null for a type that holds no schedule templates of its own (a built-in one).
 */
export async function ensureKindScheduleTemplate(
  db: TransactionClient,
  templateId: number,
  congregationId: number,
  kind: ScheduleKind,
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
  return createKindScheduleTemplate(db, { id: templateId, name: template.name }, congregationId, kind)
}

/**
 * Gives a template the schedule templates its items call for, and brings them up to date: a programme one named after
 * it when it has parts, a duty one when it has services (no name: the catalogue names it), suggested by it in that
 * order. Each starts with no responsible: Réglages › « Modèles de planning » gives it one (6b-1b), a type holding no
 * responsibles of its own besides D54's (plan 9a). Names are written on creation only: « Modèles de planning » owns them
 * after. Its items, the ones of its kind with no schedule template included, are filed in the one of their sort.
 * Never a system template's (the freeform one, which the migration names by its key). Idempotent.
 */
export async function syncTemplateScheduleTemplates(db: TransactionClient, templateId: number, congregationId: number) {
  // Two writers syncing one template at the same moment would each make its schedule templates: inside the caller's
  // transaction, its row is locked first.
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
  if (!template || isSystemTemplate(template.key)) return

  for (const kind of SCHEDULE_KINDS) {
    const existing = template.scheduleTemplates.find(link => link.scheduleTemplate.kind === kind)?.scheduleTemplate
    const hasItems =
      (await db.templateItem.count({ where: { templateId, congregationId, AND: [SORT_ITEMS[kind]] } })) > 0
    const scheduleTemplateId =
      existing?.id ??
      (hasItems
        ? await createKindScheduleTemplate(db, { id: templateId, name: template.name }, congregationId, kind)
        : null)
    if (scheduleTemplateId == null) continue
    // The kind's own items of this sort that are not in it yet (rows with no schedule template, or in another one).
    await db.templateItem.updateMany({
      where: {
        templateId,
        congregationId,
        AND: [
          SORT_ITEMS[kind],
          { OR: [{ scheduleTemplateId: null }, { scheduleTemplateId: { not: scheduleTemplateId } }] },
        ],
      },
      data: { scheduleTemplateId },
    })
  }
}

/** A kind's responsible of each scope, as an archive older than 2.21 holds them (its own rows, no schedule templates). */
export interface KindResponsibleRoles {
  programme: number | null
  service: number | null
}

/**
 * Writes a kind's archived responsibles onto its first schedule template of each sort, none for a scope without one:
 * what the sync did on every pass until 6b-1b, kept for restoring an archive whose kinds hold their responsibles there
 * alone (2.20 and older, which carries no schedule templates), so restoring gives what migrating live data gave. The
 * roles come from the archive, never from rows of the kind (plan 9a).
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
 * Deletes the schedule templates only this template suggests: they go with it, every item in them first — the kind's
 * own items and those a template holds under no kind (6b-1), which could not be left with no owner. The kind's items in
 * a template another type uses stay there, as that template's own. The board documents choosing the templates going
 * are moved onto their schedules first (6c, rehomeScheduleTemplateChoice): returned, for the deletion's audit.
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
  // The board documents choosing them keep showing their schedules, which stay (6c).
  const boardDocuments = await rehomeScheduleTemplateChoice(db, ids, congregationId)
  if (ids.length > 0) {
    await db.templateItem.deleteMany({ where: { scheduleTemplateId: { in: ids }, congregationId } })
    await db.scheduleTemplate.deleteMany({ where: { id: { in: ids }, congregationId } })
  }
  // Its items in the templates other types still use become those templates' own (6b-2): the kind's cascade would take
  // them out of a template another type gives its meetings.
  await db.templateItem.updateMany({
    where: { templateId, scheduleTemplateId: { not: null }, congregationId },
    data: { templateId: null },
  })
  return { boardDocuments }
}
