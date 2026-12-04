import { isSystemTemplate } from '~/features/events/model/event-template.type'
import { readRuleAnswers } from '~/features/events/model/rule-values'
import { copyAudience } from '~/features/events/server/event-audience.server'
import * as m from '~/i18n/paraglide/messages'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * « Dupliquer » on a meeting type: another type using the same schedule templates, in their order, not copies of them
 * (user, 2026-11-27), each one in the event form or not as there (D59). Its meetings get the same items, and what
 * « Modèles de planning » changes in a template reaches both types. Its own fields and its questions (no answers) are
 * copied, and so are its repetitions in force or to come when asked (`withRepetitions`); its name says it is a copy.
 * Answers how many repetitions it took.
 */
export async function duplicateTemplate(
  db: TransactionClient,
  templateId: number,
  congregationId: number,
  actorId: number,
  { today, withRepetitions }: { today: string; withRepetitions: boolean },
) {
  const source = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    include: {
      scheduleTemplates: {
        orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
        select: { scheduleTemplateId: true, order: true, inForm: true },
      },
      fields: {
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, type: true, options: true, order: true, showOnDocuments: true },
      },
    },
  })
  if (!source) return null

  // System templates are looked up by key at runtime — duplicating them just
  // clutters the list with an untethered `-copy-<ts>` row. The UI hides the
  // Duplicate button; this is the server-side match.
  if (isSystemTemplate(source.key)) return null

  const duplicated = await db.eventTemplate.create({
    data: {
      name: m.events_template_copy_name({ name: source.name }),
      key: `${source.key}-copy-${Date.now()}`,
      description: source.description,
      // Not the day an older one left on it, which the job would make a repetition of: its own are copied below.
      isRecurring: false,
      attendanceKind: source.attendanceKind,
      // Its length (D14): a copy of a cleaning week lasts its week.
      wholeDays: source.wholeDays,
      durationDays: source.durationDays,
      // Its default audience (D62), for the same people.
      restricted: source.restricted,
      congregationId,
    },
  })
  await copyAudience(db, { eventKindId: source.id }, { eventKindId: duplicated.id }, congregationId)
  if (source.scheduleTemplates.length > 0) {
    await db.eventKindScheduleTemplate.createMany({
      data: source.scheduleTemplates.map(link => ({
        eventKindId: duplicated.id,
        scheduleTemplateId: link.scheduleTemplateId,
        order: link.order,
        inForm: link.inForm,
        congregationId,
      })),
    })
  }
  // One by one: its repetitions' answers name each question by its id.
  const fieldIds = new Map<number, number>()
  for (const { id, ...field } of source.fields) {
    const copied = await db.eventKindField.create({
      data: { ...field, eventKindId: duplicated.id, congregationId },
      select: { id: true },
    })
    fieldIds.set(id, copied.id)
  }
  const repetitions = !withRepetitions
    ? 0
    : await copyRepetitions(db, {
        from: templateId,
        to: duplicated.id,
        fieldIds,
        today,
        congregationId,
      })
  audit({
    action: AuditAction.TemplateDuplicated,
    congregationId,
    actorId,
    entityType: 'EventTemplate',
    entityId: duplicated.id,
    metadata: { from: templateId, ...(repetitions > 0 && { repetitions }) },
  })
  return { ...duplicated, repetitions }
}

/**
 * Copies a kind's repetitions in force or to come: their rhythm, name, end, answers and audience, from today on, as ones the job
 * has made no event of yet. Not their people: naming them would publish their events and tell them at once (D68, D72).
 */
async function copyRepetitions(
  db: TransactionClient,
  copy: { from: number; to: number; fieldIds: ReadonlyMap<number, number>; today: string; congregationId: number },
): Promise<number> {
  const { congregationId, today } = copy
  const rules = await db.recurrenceRule.findMany({
    where: { eventKindId: copy.from, congregationId, OR: [{ validUntil: null }, { validUntil: { gte: today } }] },
    // All copied from today: in the order they started, which the copies' ids keep.
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      weekDay: true,
      startTime: true,
      endTime: true,
      name: true,
      validFrom: true,
      validUntil: true,
      fieldValues: true,
      restricted: true,
    },
  })
  // One by one, each with its audience.
  for (const { id, ...rule } of rules) {
    const copied = await db.recurrenceRule.create({
      data: {
        ...rule,
        validFrom: rule.validFrom < today ? today : rule.validFrom,
        fieldValues: answersOf(rule.fieldValues, copy.fieldIds),
        eventKindId: copy.to,
        congregationId,
      },
      select: { id: true },
    })
    await copyAudience(db, { recurrenceRuleId: id }, { recurrenceRuleId: copied.id }, congregationId)
  }
  return rules.length
}

/** A repetition's answers under the copied questions: one to a question that is gone stays behind. */
function answersOf(
  stored: unknown,
  fieldIds: ReadonlyMap<number, number>,
): Record<string, { value: string; memberId: number | null }> {
  return Object.fromEntries(
    Object.entries(readRuleAnswers(stored)).flatMap(([fieldId, answer]) => {
      const copied = fieldIds.get(Number(fieldId))
      return copied == null ? [] : [[String(copied), answer]]
    }),
  )
}
