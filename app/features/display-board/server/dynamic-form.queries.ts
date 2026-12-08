import type { Prisma } from '~/database/generated/client'
import { newDocumentAppearance } from '~/features/display-board/model/board-appearance'
import { DynamicType, isDynamicType } from '~/features/display-board/model/dynamic-document.type'
import { initialSelection, selectionConfig } from '~/features/display-board/model/programme-selection'
import { parseAppearance } from '~/features/display-board/schemas/appearance.schema'
import { readStoredProgrammeConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { countHighlighted, listSectionChoices } from '~/features/display-board/server/document-form.queries'
import { listAvailableDynamicTypes } from '~/features/display-board/server/dynamic-documents.server'
import { previewDocumentData } from '~/features/display-board/server/dynamic-preview.server'
import { programmeScheduleChoices } from '~/features/display-board/server/programme-schedule-choices.queries'
import { holdersOfTasks, TEMPLATE_TASK_SELECT } from '~/features/display-board/server/table-holders.queries'
import { type EventViewer, getTemplates } from '~/features/events/index.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'

/** An existing document by its id, or a new one of a type, under the title its form starts from. */
export type DynamicFormTarget = { id: number } | { type: string; ref: string | null; title: string }

/** What a document already chose, by type id, so the form still offers it when nothing shows it any more. */
function storedChoices(config: unknown) {
  const read = readStoredProgrammeConfig(config)
  if (read?.shape !== 'schedules') return {}
  return Object.fromEntries(
    read.config.kinds.map(kind => [
      kind.kindId,
      { templateIds: kind.scheduleTemplateIds, names: kind.scheduleNames, keys: kind.scheduleKeys },
    ]),
  )
}

/**
 * The types a programme can show (every one of the congregation, the freeform one included), each with the schedules
 * the document may choose.
 */
async function programmeKinds(db: TransactionClient, congregationId: number, viewer: EventViewer, stored: unknown) {
  const [kinds, choices] = await Promise.all([
    getTemplates(db, congregationId),
    programmeScheduleChoices(db, congregationId, viewer, storedChoices(stored)),
  ])
  return kinds.map(kind => ({
    id: kind.id,
    name: kind.name,
    schedules: choices.find(each => each.id === kind.id)?.schedules ?? [],
  }))
}

/** A new document's defaults: a programme shows each type's suggested schedules. */
function newDocument(
  type: DynamicType,
  target: DynamicFormTarget,
  sectionId: number,
  now: Date,
  templates: Awaited<ReturnType<typeof programmeKinds>>,
) {
  return {
    id: null,
    type,
    ref: 'ref' in target ? target.ref : null,
    title: 'title' in target ? target.title : '',
    sectionId,
    visibleFrom: now as Date | null,
    visibleUntil: null as Date | null,
    isHighlighted: false,
    showServices: false,
    dynamicConfig:
      type === DynamicType.Programme
        ? (selectionConfig(initialSelection(null, templates), templates) as Prisma.JsonValue)
        : null,
  }
}

/** The event kinds a « Liste d’évènements » may list, by name. */
async function eventKindChoices(db: TransactionClient, congregationId: number) {
  const kinds = await db.eventTemplate.findMany({
    where: { congregationId },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      // Its duty schedules whose in-form duties are its conductors: the « Agenda hebdomadaire » chooses one of them.
      scheduleTemplates: {
        where: { inForm: true, scheduleTemplate: { kind: 'duty' } },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: { scheduleTemplate: { select: { id: true, name: true } } },
      },
    },
  })
  return kinds.map(kind => ({
    id: kind.id,
    name: kind.name,
    // An unnamed schedule reads by the name of the type it is suggested to: there is no other name for it.
    duties: kind.scheduleTemplates.map(link => ({
      id: link.scheduleTemplate.id,
      name: link.scheduleTemplate.name ?? kind.name,
    })),
  }))
}

/** The event kinds a « Tableau » may show, each with its duty schedules: the schedule it reads is one of them. */
function tableKindChoices(db: TransactionClient, congregationId: number) {
  return db.eventTemplate
    .findMany({
      where: { congregationId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        scheduleTemplates: {
          where: { scheduleTemplate: { kind: 'duty' } },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
          select: {
            scheduleTemplate: {
              select: { id: true, name: true, items: { select: TEMPLATE_TASK_SELECT } },
            },
          },
        },
      },
    })
    .then(kinds =>
      kinds.map(kind => ({
        id: kind.id,
        name: kind.name,
        schedules: kind.scheduleTemplates.map(link => ({
          id: link.scheduleTemplate.id,
          // A duty schedule is named, or unnamed only as the catalogue's « Services ».
          name: link.scheduleTemplate.name ?? m.settings_schedule_templates_services_label(),
          holders: holdersOfTasks(link.scheduleTemplate.items),
        })),
      })),
    )
}

/** The kinds a document's form offers: a « Liste d’évènements » lists any kind, a « Tableau » one with its schedules. */
function kindChoicesOf(db: TransactionClient, congregationId: number, type: DynamicType) {
  if (type === DynamicType.EventsList || type === DynamicType.Week) return eventKindChoices(db, congregationId)
  if (type === DynamicType.Table) return tableKindChoices(db, congregationId)
  return Promise.resolve([])
}

/**
 * What a dynamic document's form shows: the document, or the defaults of a new one; its appearance; the
 * sections and, for a programme, the templates to choose from; how many others are « à la une »; and its
 * data today, for the preview. Null for a document that is not this congregation's, or an unknown type.
 */
export async function loadDynamicForm(
  db: TransactionClient,
  {
    congregationId,
    now,
    viewer,
    document: target,
  }: { congregationId: number; now: Date; viewer: EventViewer; document: DynamicFormTarget },
) {
  const existing =
    'id' in target
      ? await db.boardDynamicDocumentSettings.findFirst({ where: { id: target.id, congregationId } })
      : null
  if ('id' in target && existing == null) return null
  const type = existing?.dynamicType ?? ('type' in target ? target.type : '')
  if (!isDynamicType(type)) return null

  const [sections, templates, kinds, highlightedOthers] = await Promise.all([
    listSectionChoices(db, congregationId),
    type === DynamicType.Programme ? programmeKinds(db, congregationId, viewer, existing?.dynamicConfig) : [],
    kindChoicesOf(db, congregationId, type),
    countHighlighted(db, congregationId, existing ? { kind: 'dynamic', id: existing.id } : undefined),
  ])
  const document = existing
    ? {
        id: existing.id as number | null,
        type,
        ref: existing.dynamicRef,
        title: existing.title,
        sectionId: existing.sectionId,
        visibleFrom: existing.visibleFrom,
        visibleUntil: existing.visibleUntil,
        isHighlighted: existing.isHighlighted,
        showServices: existing.showServices,
        dynamicConfig: existing.dynamicConfig,
      }
    : newDocument(type, target, sections[0]?.id ?? 0, now, templates)
  // As it prints: the events for everyone.
  const data = await previewDocumentData(
    db,
    congregationId,
    { type, ref: document.ref, showServices: document.showServices },
    document.dynamicConfig,
  )

  return {
    document,
    // A stored appearance reads as it was saved; a new document starts from the new-document default.
    appearance: existing ? parseAppearance(type, existing.appearance) : newDocumentAppearance(type),
    sections,
    templates,
    kinds,
    highlightedOthers,
    data,
  }
}

/**
 * The types a new dynamic document can show here, whether the board has a section to put it in, and
 * the documents already added, by `type|ref`, so one shown once leads to it rather than to a second.
 */
export async function listDynamicChoices(db: TransactionClient, congregationId: number) {
  const [available, sections, documents] = await Promise.all([
    listAvailableDynamicTypes(db, congregationId),
    db.boardSection.count({ where: { congregationId } }),
    db.boardDynamicDocumentSettings.findMany({
      where: { congregationId },
      orderBy: { id: 'asc' },
      select: { id: true, dynamicType: true, dynamicRef: true },
    }),
  ])
  const existing: Record<string, number> = {}
  for (const doc of documents) existing[`${doc.dynamicType}|${doc.dynamicRef ?? ''}`] ??= doc.id
  return { available, hasSection: sections > 0, existing }
}
