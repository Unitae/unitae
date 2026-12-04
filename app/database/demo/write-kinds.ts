// Writes the kinds round B brought into the demo congregation (spec D26, plan 7f) as a congregation would make them:
// through the app's own services, so that every rule they hold holds here too. Then one run of the recurring-events job
// creates their events ahead, gives them their schedules and fills the conductors the recurrences name, and each
// cleaning week and witnessing weekend is given its groups, as their responsibles would, and published.
import { categorical } from '@unitae/tokens'
import { FOR_EVERYONE } from '../../features/events/model/audience'
import { EventStatus } from '../../features/events/model/event-status.type'
import type { KindFieldType } from '../../features/events/model/kind-field.type'
import { ScheduleKind } from '../../features/events/model/schedule.type'
import { createScheduleTemplate } from '../../features/events/server/create-schedule-template.server'
import { setKindDuration } from '../../features/events/server/kind-duration.server'
import { createKindField } from '../../features/events/server/kind-fields.server'
import { setEventKindResponsible } from '../../features/events/server/kind-responsible.server'
import {
  addKindScheduleTemplate,
  setKindScheduleTemplateInForm,
} from '../../features/events/server/kind-schedule-templates.server'
import { createProgrammeOnDay } from '../../features/events/server/programme-creation.server'
import { extendRecurringEvents } from '../../features/events/server/recurring-events.server'
import { createRepetition } from '../../features/events/server/repetition-writes.server'
import { setEventSchedulesStatus } from '../../features/events/server/schedules.server'
import { upsertTemplateServicePart } from '../../features/events/server/template-items.server'
import { templateKey } from '../../features/settings/model/template-key'
import { createEventTemplate } from '../../features/settings/server/event-template.server'
import type { TransactionClient } from '../../shared/infra/db.server'
import { addDays, dayOf } from '../../shared/utils/calendar-day'
import type { PrismaClient } from '../generated/client'
import {
  CLEANING,
  cleaningGroup,
  type DemoKindsPlan,
  FIELD_SERVICE,
  WITNESSING,
  WITNESSING_POINTS,
  witnessingHolders,
} from './kinds'

interface Context {
  congregationId: number
  /** Who makes them: the demo's administrator. */
  actorId: number
  timeZone: string
  now: Date
  /** A person's member id, by index. */
  members: readonly number[]
  /** A group's id, by index. */
  groupIds: readonly number[]
  /** The town of a congregation nearby, which takes a witnessing point some weekends. */
  neighbour: string
}

type Field = { name: string; type: KindFieldType; options?: readonly string[]; showOnDocuments: boolean }

/** A service's answer: a refusal stops the seed with its reason, never a demo missing a part it was meant to have. */
function must<T>(answer: T, what: string): Exclude<T, null | { ok: false } | { refused: unknown }> {
  if (answer == null) throw new Error(`The demo's ${what} found nothing to write to`)
  if (typeof answer === 'object' && 'ok' in answer && answer.ok === false) {
    throw new Error(`The demo's ${what} was refused: ${'reason' in answer ? String(answer.reason) : 'no reason'}`)
  }
  if (typeof answer === 'object' && 'refused' in answer) {
    throw new Error(`The demo's ${what} was refused: ${String(answer.refused)}`)
  }
  return answer as Exclude<T, null | { ok: false } | { refused: unknown }>
}

/** The three kinds, by what they are: what the board's documents show. */
export interface NewKinds {
  fieldService: number
  cleaning: number
  witnessing: number
  /** Their duties schedule templates, as a programme document chooses them. */
  cleaningSchedule: number
  witnessingSchedule: number
}

/** Writes the three kinds, their recurrences and their events; answers the kinds and how many events it created. */
export async function writeNewKinds(
  prisma: PrismaClient,
  plan: DemoKindsPlan,
  ctx: Context,
): Promise<{ kinds: NewKinds; created: number }> {
  const db = prisma as unknown as TransactionClient
  const { congregationId, actorId } = ctx
  const role = async (key: string) =>
    (await prisma.role.findFirstOrThrow({ where: { key, congregationId }, select: { id: true } })).id
  const today = dayOf(ctx.now, ctx.timeZone)

  // « Réunion pour la prédication »: its questions, its conductor filled in the form, its recurrences.
  const fieldService = await kind(db, FIELD_SERVICE.name, categorical.light[2] as string, ctx)
  const [place, format, note] = await fields(
    db,
    fieldService,
    [FIELD_SERVICE.fields.place, FIELD_SERVICE.fields.format, FIELD_SERVICE.fields.note],
    ctx,
  )
  const overseer = await role('service-overseer')
  const { items: conductors } = await schedule(db, fieldService, FIELD_SERVICE.schedule, overseer, ctx, [
    { name: FIELD_SERVICE.duty, allowedRoleIds: [await role('elder'), await role('assistant-servant')] },
  ])
  must(await setEventKindResponsible(db, fieldService, overseer, congregationId, actorId), 'field service responsible')
  for (const rule of plan.fieldService) {
    const group = rule.group == null ? null : ctx.groupIds[rule.group]
    const made = await createRepetition(
      db,
      fieldService,
      {
        weekDay: rule.weekDay,
        startTime: rule.start,
        endTime: rule.end,
        validFrom: today,
        validUntil: null,
        name: group == null ? null : 'Prédication par groupe',
        fieldValues: {
          [place as number]: { value: rule.place, memberId: null },
          [format as number]: { value: rule.format, memberId: null },
          ...(rule.place === 'Salle du Royaume' && {
            [note as number]: { value: 'Ouvrir la salle 15 minutes avant.', memberId: null },
          }),
        },
        assignees: { [conductors[0] as number]: ctx.members[rule.conductor] as number },
        audience: group == null ? FOR_EVERYONE : { restricted: true, groups: [group], roles: [], members: [] },
      },
      { congregationId, actorId },
    )
    must(made, `field service recurrence on day ${rule.weekDay} at ${rule.start}`)
  }

  // « Semaine de nettoyage »: a week at a time, its group given in the form.
  const cleaningCoordinator = await role('coordinateur-nettoyage')
  const cleaning = await kind(db, CLEANING.name, categorical.light[6] as string, ctx, CLEANING.days)
  const [instructions] = await fields(db, cleaning, [CLEANING.field], ctx)
  const cleaningSchedule = await schedule(db, cleaning, CLEANING.schedule, cleaningCoordinator, ctx, [
    { name: CLEANING.duty, allowedRoleIds: [], holders: { allowsGroup: true, allowsText: false } },
  ])
  must(
    await setEventKindResponsible(db, cleaning, cleaningCoordinator, congregationId, actorId),
    'cleaning responsible',
  )
  await wholeWeeks(db, cleaning, CLEANING.weekDay, today, ctx, {
    [instructions as number]: { value: CLEANING.instructions, memberId: null },
  })

  // « Témoignage public »: a weekend at a time, each point given to a group or to the congregation nearby.
  const witnessingService = await role('tpl')
  const witnessing = await kind(db, WITNESSING.name, categorical.light[3] as string, ctx, WITNESSING.days)
  const witnessingSchedule = await schedule(
    db,
    witnessing,
    WITNESSING.schedule,
    witnessingService,
    ctx,
    WITNESSING_POINTS.map(name => ({ name, allowedRoleIds: [], holders: { allowsGroup: true, allowsText: true } })),
  )
  must(
    await setEventKindResponsible(db, witnessing, witnessingService, congregationId, actorId),
    'witnessing responsible',
  )
  await wholeWeeks(db, witnessing, WITNESSING.weekDay, today, ctx, {})

  // The job, once, as each night: in a transaction, so that what it gives its events leaves them untouched.
  const created = await prisma.$transaction(
    tx =>
      extendRecurringEvents(tx as unknown as TransactionClient, {
        congregationId,
        timeZone: ctx.timeZone,
        now: ctx.now,
      }),
    { timeout: 120_000 },
  )

  // The week under way, which the job never creates (it plans from today): made by hand, as « Créer un nouvel évènement »
  // would, so that the cleaning sheet opens on this week.
  const monday = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7))
  const thisWeek =
    monday < today
      ? await createProgrammeOnDay(
          db,
          { templateId: cleaning, day: monday },
          { congregationId, timezone: ctx.timeZone, actorId },
        )
      : null
  await giveGroups(
    prisma,
    cleaning,
    ctx,
    day => [{ group: cleaningGroup(day, ctx.groupIds.length) }],
    cleaningSchedule.items,
  )
  await giveGroups(
    prisma,
    witnessing,
    ctx,
    day => witnessingHolders(day, ctx.groupIds.length, ctx.neighbour),
    witnessingSchedule.items,
  )
  return {
    kinds: {
      fieldService,
      cleaning,
      witnessing,
      cleaningSchedule: cleaningSchedule.id,
      witnessingSchedule: witnessingSchedule.id,
    },
    created: created + (thisWeek == null ? 0 : 1),
  }
}

/** A kind made in « Types d'évènement », its colour, and its length when it lasts whole days. */
async function kind(db: TransactionClient, name: string, color: string, ctx: Context, days?: number) {
  const taken = await db.eventTemplate.findMany({
    where: { congregationId: ctx.congregationId },
    select: { key: true },
  })
  const { id } = await createEventTemplate(db, {
    name,
    key: templateKey(
      name,
      taken.map(each => each.key),
    ),
    congregationId: ctx.congregationId,
    actorId: ctx.actorId,
  })
  await db.eventTemplate.update({ where: { id }, data: { color } })
  if (days != null) {
    must(await setKindDuration(db, id, { wholeDays: true, durationDays: days }, ctx), `${name}'s length`)
  }
  return id
}

/** Its questions, in their order; answers their ids. */
async function fields(db: TransactionClient, kindId: number, list: readonly Field[], ctx: Context) {
  for (const field of list) {
    const made = await createKindField(
      db,
      kindId,
      {
        name: field.name,
        type: field.type,
        options: field.options ? [...field.options] : undefined,
        showOnDocuments: field.showOnDocuments,
      },
      ctx.congregationId,
      ctx.actorId,
    )
    must(made, `question « ${field.name} »`)
  }
  const made = await db.eventKindField.findMany({
    where: { eventKindId: kindId, congregationId: ctx.congregationId },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  return made.map(field => field.id)
}

/**
 * A duties schedule template of its own, its duties, used by the kind and filled in its event form; answers its id
 * and its duties' template item ids, in their order.
 */
async function schedule(
  db: TransactionClient,
  kindId: number,
  name: string,
  responsibleRoleId: number,
  ctx: Context,
  duties: { name: string; allowedRoleIds: number[]; holders?: { allowsGroup: boolean; allowsText: boolean } }[],
) {
  const { congregationId, actorId } = ctx
  const made = await createScheduleTemplate(
    db,
    { name, kind: ScheduleKind.Duty, responsibleRoleId },
    congregationId,
    actorId,
  )
  if (!made.ok) throw new Error(`The demo schedule template « ${name} » was refused: ${made.reason}`)
  for (const duty of duties) {
    await upsertTemplateServicePart(
      db,
      { scheduleTemplateId: made.id, templateId: null },
      { name: duty.name, key: templateKey(duty.name, []), allowedRoleIds: duty.allowedRoleIds, holders: duty.holders },
      congregationId,
      actorId,
    )
  }
  must(await addKindScheduleTemplate(db, kindId, made.id, congregationId, actorId), `schedule « ${name} » on its kind`)
  must(
    await setKindScheduleTemplateInForm(db, kindId, made.id, true, congregationId, actorId),
    `schedule « ${name} » in its form`,
  )
  const items = await db.templateItem.findMany({
    where: { scheduleTemplateId: made.id, congregationId },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  return { id: made.id, items: items.map(item => item.id) }
}

/** A kind of whole days coming back every week, from today, on `weekDay`. */
async function wholeWeeks(
  db: TransactionClient,
  kindId: number,
  weekDay: number,
  today: string,
  ctx: Context,
  fieldValues: Record<number, { value: string; memberId: null }>,
) {
  const made = await createRepetition(
    db,
    kindId,
    { weekDay, startTime: '', endTime: '', validFrom: today, validUntil: null, name: null, fieldValues, assignees: {} },
    { congregationId: ctx.congregationId, actorId: ctx.actorId },
  )
  must(made, `weekly recurrence of kind ${kindId}`)
}

/**
 * Gives each event of the kind its holders, as its responsible would, duty by duty in the template's order, and
 * publishes it: a person's work, so these events read as prepared (spec §5.1a). Written as they are, never through a
 * writer that tells: the demo sends no e-mail.
 */
async function giveGroups(
  prisma: PrismaClient,
  kindId: number,
  ctx: Context,
  holdersOn: (day: string) => ({ group: number } | { text: string })[],
  duties: readonly number[],
) {
  const { congregationId } = ctx
  const events = await prisma.event.findMany({
    where: { templateId: kindId, congregationId },
    select: { id: true, startDate: true, items: { select: { id: true, templateItemId: true } } },
  })
  for (const event of events) {
    const holders = holdersOn(dayOf(event.startDate, ctx.timeZone))
    for (const [index, duty] of duties.entries()) {
      const item = event.items.find(each => each.templateItemId === duty)
      const holder = holders[index]
      if (item == null || holder == null) continue
      await prisma.item.update({
        where: { id: item.id },
        data:
          'group' in holder ? { assigneeGroupId: ctx.groupIds[holder.group] ?? null } : { assigneeText: holder.text },
      })
    }
  }
  const ids = events.map(event => event.id)
  await prisma.event.updateMany({ where: { id: { in: ids }, congregationId }, data: { status: EventStatus.Released } })
  await setEventSchedulesStatus(prisma as unknown as TransactionClient, ids, EventStatus.Released, congregationId)
}
