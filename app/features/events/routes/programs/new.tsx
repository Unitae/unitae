import { parseWithZod } from '@conform-to/zod/v4'
import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { readAudienceField } from '~/features/events/model/audience-form'
import { dayInSameWeek } from '~/features/events/model/empty-meetings'
import { readEventFormat } from '~/features/events/model/event-format.type'
import { type ProgrammeCreationInput, programmeCreationSchema } from '~/features/events/schemas/program-new.schema'
import { canManageAnyProgram } from '~/features/events/server/events-auth.server'
import { createFreeformProgramme } from '~/features/events/server/freeform-programme.server'
import { kindFillsInForm } from '~/features/events/server/in-form-schedules.queries'
import { getProgrammeCreationData } from '~/features/events/server/programme-creation.queries'
import {
  type CreationContext,
  type CreationTiming,
  createProgrammeOnDay,
  ProgrammeExistsError,
} from '~/features/events/server/programme-creation.server'
import { responsibleKindIds } from '~/features/events/server/schedule-rights.server'
import { ProgrammeCreationForm } from '~/features/events/ui/creation/ProgrammeCreationForm'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'
import { PageHeader } from '~/shared/ui/PageHeader'
import { dayOf, isCalendarDay } from '~/shared/utils/calendar-day'
import type { Route } from './+types/new'
import { fieldRefusalErrors, saveEventFieldAnswers } from './events/_event-field-answers.server'

type Session = Awaited<ReturnType<typeof getSession>>

/** The fields the server may refuse in an event's timing, named for the form. */
const TIMING_FIELDS = new Set(['startTime', 'endTime', 'lastDay'])

export const meta: Route.MetaFunction = () => [{ title: m.programs_new_meta_title() }]

/**
 * Who creates what: a programme manager any kind, and « Autre évènement »; a kind's own responsible, their
 * kinds only. Nobody else reaches the page.
 */
export function loader({ context, request }: Route.LoaderArgs) {
  const canManage = context.get(permissionsContext).has(Permission.CanManagePrograms)
  const { id: accountId } = context.get(currentAccountContext)
  const { timezone } = context.get(congregationContext)
  const today = dayOf(new Date(), timezone)
  // A week of the programmes list: its Monday, or today in the week under way. One gone by opens on its own day: only
  // the save refuses it.
  const day = new URL(request.url).searchParams.get('day')

  return withScopeFromContext(context, async (db, congregationId) => {
    // The kinds whose own responsible the caller is.
    const templateIds = canManage ? null : await responsibleKindIds(db, accountId, congregationId)
    if (templateIds?.length === 0) throw redirect('/programs')
    const { templates, people, audienceChoices } = await getProgrammeCreationData(db, {
      congregationId,
      templateIds,
      today,
    })
    return {
      templates,
      people,
      audienceChoices,
      today,
      canManage,
      day: isCalendarDay(day) ? openingDay(day, today) : null,
    }
  })
}

const openingDay = (day: string, today: string) => (day < today && dayInSameWeek(day, 0) >= today ? today : day)

export default function NewProgrammesPage({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <div className="flex max-w-6xl flex-col gap-5">
      <PageHeader
        title={m.programs_new_page_title()}
        breadcrumbs={[{ label: m.sidebar_programs(), to: '/programs' }, { label: m.programs_new_page_title() }]}
      />
      <ProgrammeCreationForm {...loaderData} result={actionData} />
    </div>
  )
}

export async function action({ request, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  const can = (permission: Permission) => permissions.has(permission)
  const { id: actorId } = context.get(currentAccountContext)
  const { timezone } = context.get(congregationContext)
  const formData = await request.formData()
  const submission = parseWithZod(formData, {
    schema: programmeCreationSchema(dayOf(new Date(), timezone)),
  })
  // A page opened before its series mode went away: refused to the whole form, the only error it would show.
  const unknownMode = submission.payload.mode !== 'single' && submission.payload.mode !== 'freeform'
  if (submission.status !== 'success') {
    const formErrors = unknownMode ? [m.programs_new_error_unavailable()] : undefined
    return data({ result: submission.reply({ formErrors }) }, { status: 400 })
  }
  const input = submission.value
  const session = await getSession(request.headers.get('Cookie'))

  // Refusals are caught outside the transaction, which must not commit on them.
  try {
    const next = await withScopeFromContext(context, async (db, congregationId) => {
      if (!(await canManageAnyProgram(db, can, actorId, congregationId))) throw redirect('/programs')
      const allowed = can(Permission.CanManagePrograms) ? null : await responsibleKindIds(db, actorId, congregationId)
      if (!mayCreate(input, allowed)) throw redirect('/programs')
      return create(db, input, { congregationId, timezone, actorId }, session, formData)
    })
    return redirect(next, { headers: { 'Set-Cookie': await commitSession(session) } })
  } catch (error) {
    if (error instanceof FieldAnswerRefused) {
      return data({ result: submission.reply({ fieldErrors: fieldRefusalErrors(error.refusal) }) }, { status: 400 })
    }
    // Hours, a last day or who it is for refused: under its field, the creation undone.
    if (error instanceof ValidationError && (TIMING_FIELDS.has(error.field) || error.field === 'audience')) {
      return data({ result: submission.reply({ fieldErrors: { [error.field]: [error.message] } }) }, { status: 400 })
    }
    if (error instanceof ProgrammeExistsError) {
      const result = submission.reply({ fieldErrors: { day: [m.programs_new_error_exists()] } })
      return data({ result, existingId: error.eventId }, { status: 409 })
    }
    if (error instanceof NotFoundError) {
      return data({ result: submission.reply({ formErrors: [m.programs_new_error_unavailable()] }) }, { status: 400 })
    }
    throw error
  }
}

/**
 * The timing a kind's event was given. A field sent and cleared stays blank, to be refused: Conform reads it as not sent,
 * which is the kind's (an older open page sends none).
 */
function kindTiming(input: Extract<ProgrammeCreationInput, { mode: 'single' }>, formData: FormData): CreationTiming {
  const cleared = (field: string) => (formData.has(field) ? '' : undefined)
  return {
    startTime: input.startTime ?? cleared('startTime'),
    endTime: input.endTime ?? cleared('endTime'),
    lastDay: input.lastDay ?? cleared('lastDay'),
  }
}

/** The timing « Autre évènement » was given: a few hours on its day, or whole days (its last day, when sent). */
function freeformTiming(input: Extract<ProgrammeCreationInput, { mode: 'freeform' }>) {
  return input.span === 'days'
    ? { wholeDays: true, lastDay: input.lastDay }
    : { wholeDays: false, startTime: input.startTime ?? '', endTime: input.endTime ?? '' }
}

/** `allowed`: the kinds a responsible may create (responsibleKindIds); null for a programme manager. */
function mayCreate(input: ProgrammeCreationInput, allowed: number[] | null): boolean {
  if (allowed == null) return true
  if (input.mode === 'freeform') return false
  return allowed.includes(input.templateId)
}

/** Creates the event the form asks for, and answers where to go next: its page, or its form when it fills duties there. */
async function create(
  db: TransactionClient,
  input: ProgrammeCreationInput,
  ctx: CreationContext,
  session: Session,
  formData: FormData,
): Promise<string> {
  // Who it is for, where the form asks: its kind's default when it does not.
  const audience = readAudienceField(formData)
  // « Format », as the form sent it: none when it did not, or is « Non précisé ».
  const format = readEventFormat(formData.get('format')) ?? null
  const id =
    input.mode === 'single'
      ? (
          await createProgrammeOnDay(
            db,
            { templateId: input.templateId, day: input.day, ...kindTiming(input, formData), audience, format },
            ctx,
          )
        ).id
      : (
          await createFreeformProgramme(
            db,
            { name: input.name, day: input.day, ...freeformTiming(input), audience, format },
            { congregationId: ctx.congregationId, timezone: ctx.timezone, actorId: ctx.actorId },
          )
        ).id
  // An event of a kind answers its kind's questions, all or none: a refusal undoes the creation.
  if (input.mode === 'single') {
    const refused = await saveEventFieldAnswers(db, id, formData, ctx.congregationId, ctx.actorId, { keepGiven: true })
    if (refused != null) throw new FieldAnswerRefused(refused)
  }
  session.flash('success', m.programs_new_flash_single())
  // A kind filling a schedule in the event form (« Conducteur(s) »): that form, where the duties are given next.
  if (input.mode === 'single' && (await kindFillsInForm(db, input.templateId, ctx.congregationId))) {
    return `/programs/events/${id}/edit`
  }
  // The meeting's page: its schedules, their « Modifier le planning » and the assignments.
  return `/programs/events/${id}`
}

/** An answer to the kind's questions refused: the creation is undone, the question named. */
class FieldAnswerRefused extends Error {
  constructor(readonly refusal: NonNullable<Awaited<ReturnType<typeof saveEventFieldAnswers>>>) {
    super('field answer refused')
  }
}
