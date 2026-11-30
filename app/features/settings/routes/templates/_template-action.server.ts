import { parseWithZod } from '@conform-to/zod/v4'
import { data } from 'react-router'
import { isSystemTemplate } from '~/features/events'
import {
  type AddKindScheduleTemplateRefusal,
  addKindScheduleTemplate,
  deleteTemplate,
  duplicateTemplate,
  type KindDurationRefusal,
  MAX_KIND_DAYS,
  MAX_WEEKLY_KIND_DAYS,
  moveEmptyMeetings,
  orderKindScheduleTemplates,
  removeKindScheduleTemplate,
  setEventKindResponsible,
  setKindDuration,
  setKindScheduleTemplateInForm,
  updateTemplate,
} from '~/features/events/index.server'
import { updateTemplateSchema } from '~/features/settings/schemas/template.schema'
import type { TemplateActionResult } from '~/features/settings/server/template-item-action.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import { inSavepoint } from '~/shared/infra/savepoint.server'
import { handleKindFieldIntent } from './_kind-field-action.server'

export interface TemplateActor {
  id: number
  congregationId: number
  /**
   * Manages every template: how it counts, who answers for it, duplicating and deleting it. Otherwise the kind's own
   * responsible (D70), whom the caller checked with canEditKindSettings: its other fields and the schedules its events
   * start with.
   */
  isManager: boolean
  /** The congregation's zone, where its meetings' days and hours are read. */
  timeZone: string
}

const refused = (reply: unknown, status = 400): TemplateActionResult => ({
  kind: 'refused',
  response: data(reply, { status }),
})

/**
 * The template page's intents. A built-in template only takes its colour; duplicating and deleting it are for the
 * template managers. Its parts and services are written from « Modèles de planning » since 6a-1c.
 */
export async function handleTemplateAction(
  db: TransactionClient,
  templateId: number,
  formData: FormData,
  actor: TemplateActor,
): Promise<TemplateActionResult | null> {
  const intent = formData.get('intent')
  const { congregationId, id: actorId } = actor
  const template = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    select: { key: true, weekDay: true, wholeDays: true, durationDays: true, attendanceKind: true },
  })
  if (!template) return null
  if (isSystemTemplate(template.key) && intent !== 'update-template') {
    return refused({ status: 'error', error: { '': [m.settings_template_system_locked_intent()] } }, 403)
  }

  if (intent === 'update-template') {
    const submission = parseWithZod(formData, { schema: updateTemplateSchema })
    if (submission.status !== 'success') {
      // Said where the panel says refusals: a number of days out of range is no field the panel marks.
      const reply = submission.reply()
      const reasons = Object.values(reply.error ?? {}).flatMap(each => each ?? [])
      return refused({ ...reply, error: { ...reply.error, '': reasons } })
    }
    const { name, weekDay, color, startTime, endTime, attendanceKind, wholeDays, durationDays } = submission.value
    // How a template counts in attendance is the managers' call, like who runs it.
    const counting = actor.isManager ? { attendanceKind } : {}
    // Its length (D14, D59), the kind's responsible's call too (D70). A kind counted in attendance never lasts several
    // days (D23): the saved result is checked whole, then written in an order the database accepts at each step.
    const duration =
      wholeDays === undefined
        ? undefined
        : { wholeDays: wholeDays === 'true', durationDays: wholeDays === 'true' ? (durationDays ?? 1) : 1 }
    const days = duration?.durationDays ?? template.durationDays
    // A type coming back every week fits in its week (user, 2026-11-30), as it will be once saved.
    const comesBack = (weekDay === undefined ? template.weekDay : weekDay) != null
    if (comesBack && days > MAX_WEEKLY_KIND_DAYS) {
      return refused({ status: 'error', error: { '': [DURATION_REFUSALS.week()] } })
    }
    if (days > 1 && (counting.attendanceKind ?? template.attendanceKind) !== 'none') {
      // The kind's responsible doesn't set how it counts, and can't see « Assistance »: they're told who can.
      const counted = actor.isManager
        ? m.settings_template_duration_counted()
        : m.settings_template_duration_counted_responsible()
      return refused({ status: 'error', error: { '': [counted] } })
    }
    // The type's own responsible (D54), the managers' call too; a role left unoffered (« ») changes nothing.
    const responsible = actor.isManager ? responsibleOf(formData.get('responsibleRoleId')) : undefined
    // All or nothing: a refusal half way rolls back what was written before it, in its savepoint.
    try {
      await inSavepoint(db, async () => {
        const setDuration = async () => {
          if (duration === undefined) return
          const set = await setKindDuration(db, templateId, duration, congregationId, actorId)
          if (set?.ok === false) throw new KindSaveRefused(DURATION_REFUSALS[set.reason]())
        }
        // Down to one day first, before attendance may count; several days only once it no longer does.
        const shortens = duration !== undefined && duration.durationDays <= template.durationDays
        if (shortens) await setDuration()
        if (responsible !== undefined) {
          const named = await setEventKindResponsible(db, templateId, responsible, congregationId, actorId)
          if (named?.ok === false) throw new KindSaveRefused(m.settings_template_responsible_refused())
        }
        await updateTemplate(
          db,
          templateId,
          { name, weekDay, color, startTime, endTime, ...counting },
          congregationId,
          actorId,
        )
        if (!shortens) await setDuration()
      })
    } catch (error) {
      if (error instanceof KindSaveRefused) return refused({ status: 'error', error: { '': [error.message] } })
      throw error
    }
    return { kind: 'saved', message: m.settings_template_saved() }
  }

  // « Déplacer les N évènements à venir »: whoever may change the template's day may bring its meetings along.
  if (intent === 'move-meetings') {
    const { moved, removed } = await moveEmptyMeetings(db, templateId, {
      congregationId,
      timeZone: actor.timeZone,
      now: new Date(),
      actorId,
    })
    const message = [
      moved > 0 && m.settings_template_move_meetings_moved({ count: moved }),
      removed > 0 && m.settings_template_move_meetings_removed({ count: removed }),
    ]
      .filter(Boolean)
      .join(' ')
    return { kind: 'saved', message: message || m.settings_template_move_meetings_none() }
  }

  // Which schedules its events start with: the managers', and the kind's own responsible's (D54, D70).
  const scheduleIntent = await handleScheduleTemplatesIntent(db, templateId, formData, actor)
  if (scheduleIntent !== undefined) return scheduleIntent
  // Its questions (D15, D59, D60): the same two.
  const fieldIntent = await handleKindFieldIntent(db, templateId, formData, actor)
  if (fieldIntent !== undefined) return fieldIntent

  if (!actor.isManager) return null

  if (intent === 'duplicate') {
    const copy = await duplicateTemplate(db, templateId, congregationId, actorId)
    if (!copy) return null
    return {
      kind: 'moved',
      to: `/settings/templates?type=${copy.id}`,
      message: m.settings_template_view_duplicate_success({ name: copy.name }),
    }
  }

  if (intent === 'delete') {
    const result = await deleteTemplate(db, templateId, congregationId, actorId)
    if (!result.ok) {
      const message =
        result.reason === 'in-use'
          ? m.settings_template_view_delete_in_use({ count: result.eventCount })
          : m.settings_template_view_delete_error()
      return refused({ status: 'error', error: { '': [message] } }, 409)
    }
    return {
      kind: 'moved',
      to: '/settings/templates',
      message: m.settings_template_view_delete_success({ name: result.name }),
    }
  }

  return null
}

const ID = /^[1-9][0-9]*$/

/** A type's save refused half way: its savepoint rolls back what came before, and the panel says why. */
class KindSaveRefused extends Error {}

// Why setKindDuration refused a length. The result is checked whole above (« counted », « week ») and by the schema
// (« days »), so those only come from a type changed meanwhile; « system » is a built-in type's.
const DURATION_REFUSALS: Record<KindDurationRefusal, () => string> = {
  counted: () => m.settings_template_duration_counted(),
  days: () => m.settings_template_duration_days({ max: MAX_KIND_DAYS }),
  week: () => m.settings_template_duration_week({ max: MAX_WEEKLY_KIND_DAYS }),
  system: () => m.settings_template_system_locked_intent(),
}

/** A list changed meanwhile (a template gone, an order of other ids): said in the panel, which keeps its place. */
const stale = () => refused({ status: 'error', error: { '': [m.settings_template_schedules_stale()] } }, 409)

/** The responsible the form sends: a role id, « none » for no one, nothing (or blank) for no change. */
function responsibleOf(value: FormDataEntryValue | null): number | null | undefined {
  if (value === 'none') return null
  return typeof value === 'string' && ID.test(value) ? Number(value) : undefined
}

// Why « Utiliser un modèle » was refused; « Autre évènement » never shows the list, so its refusal reads as the sort's.
const USE_REFUSALS: Record<AddKindScheduleTemplateRefusal, (manager: boolean) => string> = {
  used: () => m.settings_template_schedules_used(),
  // Naming a template is « Modèles de planning »'s: the type's own responsible is told whom to ask.
  unnamed: manager =>
    manager ? m.settings_template_schedules_unnamed() : m.settings_template_schedules_unnamed_responsible(),
  'sort-used': () => m.settings_template_schedules_sort_used(),
  system: () => m.settings_template_schedules_sort_used(),
}

/**
 * The schedule templates the type uses (6b-2): « Utiliser un modèle », « Retirer », their order, and whether each
 * duties schedule is filled in the event form (« Dans le formulaire », D59). Undefined for any other intent.
 */
async function handleScheduleTemplatesIntent(
  db: TransactionClient,
  templateId: number,
  formData: FormData,
  actor: TemplateActor,
): Promise<TemplateActionResult | null | undefined> {
  const intent = formData.get('intent')
  if (
    intent !== 'use-schedule-template' &&
    intent !== 'stop-schedule-template' &&
    intent !== 'order-schedule-templates' &&
    intent !== 'in-form-schedule-template'
  )
    return undefined
  const { congregationId, id: actorId } = actor
  const raw = formData.getAll('scheduleTemplateId').map(String)
  if (raw.length === 0 || !raw.every(each => ID.test(each))) {
    return refused({ status: 'error', error: { '': [m.common_generic_error()] } })
  }
  const ids = raw.map(Number)
  const saved: TemplateActionResult = { kind: 'saved', message: m.settings_template_schedules_saved() }
  if (intent === 'order-schedule-templates') {
    return (await orderKindScheduleTemplates(db, templateId, ids, congregationId, actorId)) ? saved : stale()
  }
  if (intent === 'in-form-schedule-template') return inFormIntent(db, templateId, ids[0], formData, actor, saved)
  if (intent === 'stop-schedule-template') {
    return (await removeKindScheduleTemplate(db, templateId, ids[0], congregationId, actorId)) ? saved : stale()
  }
  const used = await addKindScheduleTemplate(db, templateId, ids[0], congregationId, actorId)
  if (used == null) return stale()
  if (!used.ok) return refused({ status: 'error', error: { '': [USE_REFUSALS[used.reason](actor.isManager)] } }, 409)
  return saved
}

/** D59: its duties filled in the event form; a programme is prepared on its own page (D38), refused. */
async function inFormIntent(
  db: TransactionClient,
  templateId: number,
  scheduleTemplateId: number,
  formData: FormData,
  actor: TemplateActor,
  saved: TemplateActionResult,
): Promise<TemplateActionResult> {
  const inForm = formData.get('inForm') === 'true'
  const set = await setKindScheduleTemplateInForm(
    db,
    templateId,
    scheduleTemplateId,
    inForm,
    actor.congregationId,
    actor.id,
  )
  if (set == null) return stale()
  if (!set.ok)
    return refused({ status: 'error', error: { '': [m.settings_template_schedules_in_form_programme()] } }, 409)
  return saved
}
