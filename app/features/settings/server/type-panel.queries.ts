import { isSystemTemplate, ScheduleKind } from '~/features/events'
import { countMeetingsToMove, kindFieldsOf } from '~/features/events/index.server'
import { kindTag, scheduleTemplateView } from '~/features/settings/model/schedule-template-view'
import { getTemplatePage } from '~/features/settings/server/template-page.queries'
import type { TransactionClient } from '~/shared/infra/db.server'
import { getRoleDisplayName } from '~/shared/types/role'

/**
 * What a meeting type's side panel shows on « Types d’évènement » (6b-2b): its own fields, how many programmes use it,
 * its untouched events ahead off its day or hours, the schedule templates it uses and those it may come to use (one
 * programme, any duties templates). Null for a type of another congregation.
 */
export async function getTypePanel(
  db: TransactionClient,
  templateId: number,
  context: { congregationId: number; timeZone: string },
) {
  const { congregationId, timeZone } = context
  const page = await getTemplatePage(db, templateId, congregationId)
  if (!page) return null
  const builtIn = isSystemTemplate(page.template.key)
  // Untouched events ahead still on the type's old day or hours, which a manager may bring along.
  const meetingsToMove = builtIn
    ? 0
    : await countMeetingsToMove(db, templateId, { congregationId, timeZone, now: new Date() })
  // By name and sort alone (user, 2026-11-30): its responsible, parts and rooms are « Modèles de planning »'s to say.
  const row = (each: (typeof page.allScheduleTemplates)[number]) => {
    const { id, title, suggestedBy } = scheduleTemplateView(each, page.roles, new Map())
    const tag = kindTag(each.kind)
    return { id, title, detail: tag === title ? '' : tag, suggestedBy }
  }
  // A duties template says whether it is filled in the event form (D59); a programme has its own page (D38).
  const schedules = page.scheduleTemplates.map(each => {
    const { suggestedBy: _, ...shown } = row(each)
    return each.kind === ScheduleKind.Duty ? { ...shown, inForm: each.inForm } : shown
  })
  // A programme template while it uses none (a meeting holds one), every duties template it does not use yet (one
  // schedule each, user 2026-11-27).
  const used = new Set(page.scheduleTemplates.map(each => each.id))
  const usesProgramme = page.scheduleTemplates.some(each => each.kind === ScheduleKind.Programme)
  // An unnamed duties template beside one the type uses unnamed is shown greyed, with why: it would be refused.
  const unnamedDuty = (each: { kind: string; name: string | null }) =>
    each.kind === ScheduleKind.Duty && !each.name?.trim()
  const usesUnnamed = page.scheduleTemplates.some(unnamedDuty)
  const candidates = page.allScheduleTemplates
    .filter(each => !used.has(each.id) && (each.kind === ScheduleKind.Duty || !usesProgramme))
    .map(each => ({ ...row(each), ...(usesUnnamed && unnamedDuty(each) ? { unavailable: 'unnamed' as const } : {}) }))
  // What the panel reads of the type, and no more: its parts and services are « Modèles de planning »'s.
  const { name, key, color, weekDay, startTime, endTime, attendanceKind, responsibleRoleId } = page.template
  const { wholeDays, durationDays } = page.template
  // A stored responsible the list no longer offers (not delegatable, or an archive's) shows as it is, kept on save.
  const offered = responsibleRoleId == null || page.roles.some(role => role.id === responsibleRoleId)
  const stored = offered
    ? null
    : await db.role.findFirst({
        where: { id: responsibleRoleId, congregationId },
        select: { id: true, key: true, name: true, isBuiltIn: true },
      })
  return {
    id: templateId,
    template: {
      name,
      key,
      color,
      weekDay,
      startTime,
      endTime,
      attendanceKind,
      responsibleRoleId,
      wholeDays,
      durationDays,
    },
    // The roles the type's own responsible may be (D54): those a schedule template may have.
    roles: page.roles,
    storedRole: stored == null ? null : { id: stored.id, label: getRoleDisplayName(stored) },
    eventCount: page.eventCount,
    builtIn,
    meetingsToMove,
    schedules,
    candidates,
    // Its questions (D15, D59, D60); a built-in type takes none.
    fields: builtIn ? [] : await kindFieldsOf(db, templateId, congregationId),
  }
}

export type TypePanelData = NonNullable<Awaited<ReturnType<typeof getTypePanel>>>
