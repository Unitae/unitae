import { parseWithZod } from '@conform-to/zod/v4'
import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { repetitionChangeSchema } from '~/features/events/schemas/repetition.schema'
import { changeRepetition } from '~/features/events/server/change-repetition.server'
import { audienceRefusalMessage } from '~/features/events/server/event-audience.server'
import { listChangeCounts } from '~/features/events/server/repetition-change-counts.queries'
import { repetitionComing } from '~/features/events/server/repetition-events.queries'
import { repetitionFormData } from '~/features/events/server/repetition-form.queries'
import { canChangeEventsOfKind } from '~/features/events/server/schedule-rights.server'
import { RepetitionChangeForm } from '~/features/events/ui/RepetitionChangeForm'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import type { Permission } from '~/shared/types/permission'
import { PageHeader } from '~/shared/ui/PageHeader'
import { dayOf, isCalendarDay } from '~/shared/utils/calendar-day'
import { requireParamId } from '~/shared/utils/params.server'
import { repetitionValuesFrom } from '../_repetition-form.server'
import type { Route } from './+types/edit'

export const meta: Route.MetaFunction = () => [{ title: m.repetitions_form_edit_title() }]

const BACK = '/programs/repetitions'

/**
 * The repetition and its form, for « Gérer » or its kind's responsible; anyone else goes back to the list, and
 * so does one that has ended: it no longer changes.
 */
async function formOf(context: Route.LoaderArgs['context'], ruleId: number, today: string) {
  const permissions = context.get(permissionsContext)
  const can = (permission: Permission) => permissions.has(permission)
  const userId = context.get(currentAccountContext).id
  const timeZone = context.get(congregationContext).timezone
  return withScopeFromContext(context, async (db, congregationId) => {
    const form = await repetitionFormData(db, { kindId: null, ruleId }, congregationId, today)
    if (form?.rule == null || !(await canChangeEventsOfKind(db, can, userId, form.kind.id, congregationId))) {
      throw redirect(BACK)
    }
    if (form.rule.validUntil != null && form.rule.validUntil < today) throw redirect(BACK)
    const coming = await repetitionComing(db, ruleId, today, { congregationId, timeZone })
    return { form, rule: form.rule, coming, userId, timeZone }
  })
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const now = new Date()
  const today = dayOf(now, context.get(congregationContext).timezone)
  const { form, rule, coming, timeZone } = await formOf(context, requireParamId(params.ruleId), today)
  return { form, rule, coming, today, now, timeZone }
}

/** Changes the repetition from a date on, its coming events with it. */
export async function action({ request, params, context }: Route.ActionArgs) {
  const ruleId = requireParamId(params.ruleId)
  const now = new Date()
  const today = dayOf(now, context.get(congregationContext).timezone)
  const { form, userId, timeZone } = await formOf(context, ruleId, today)
  const formData = await request.formData()
  // The dialog asks for the counts of a list from a day: read only, the same plan the save then applies.
  if (formData.get('intent') === 'counts') {
    const day = formData.get('from')
    const posted = repetitionValuesFrom(formData, form)
    if (typeof day !== 'string' || !isCalendarDay(day) || 'errors' in posted) return data({ counts: null })
    const counts = await withScopeFromContext(context, (db, congregationId) =>
      listChangeCounts(
        db,
        ruleId,
        {
          from: day,
          movePrepared: false,
          fieldValues: posted.values.fieldValues,
          assignees: posted.values.assignees,
        },
        { congregationId, timeZone, now },
      ),
    )
    return data({ counts })
  }
  const submission = parseWithZod(formData, { schema: repetitionChangeSchema({ wholeDays: form.kind.wholeDays }) })
  if (submission.status !== 'success') {
    return data({ errors: (submission.error ?? {}) as Record<string, string[]> }, { status: 400 })
  }
  const parsed = repetitionValuesFrom(formData, form)
  if ('errors' in parsed) return data({ errors: parsed.errors }, { status: 400 })
  const { name, weekDay, startTime, endTime, from, movePrepared } = submission.value
  const change = {
    name: name ?? null,
    weekDay,
    startTime: startTime ?? '',
    endTime: endTime ?? '',
    from,
    movePrepared,
    ...parsed.values,
  }
  const result = await withScopeFromContext(
    context,
    (db, congregationId) => changeRepetition(db, ruleId, change, { congregationId, actorId: userId, timeZone, now }),
    // Two months of meetings and their people in one go: more than a transaction's usual five seconds may hold.
    { timeout: 30_000 },
  )
  if (result == null) throw redirect(BACK)
  if ('refused' in result) {
    if (result.refused === 'ended') throw redirect(BACK)
    const errors: Record<string, string[]> =
      result.refused === 'from'
        ? { from: [m.repetitions_error_from()] }
        : { audience: [audienceRefusalMessage(result.refused)] }
    return data({ errors }, { status: 400 })
  }
  const session = await getSession(request.headers.get('Cookie'))
  session.flash('success', savedMessage(result))
  // One that takes over later shows on this one's row, as its change to come.
  const shown = result.from != null && result.from > today ? ruleId : result.id
  return redirect(`${BACK}?repetition=${shown}`, { headers: { 'Set-Cookie': await commitSession(session) } })
}

/** « Récurrence enregistrée. 6 évènements déplacés. »: what became of its coming events, beyond their values. */
function savedMessage({ moved, left, dropped }: { moved: number; left: number; dropped: number }): string {
  return [
    m.repetitions_flash_saved(),
    moved > 0 && m.repetitions_flash_moved({ count: moved }),
    left > 0 && m.repetitions_flash_left({ count: left }),
    dropped > 0 && m.repetitions_flash_dropped({ count: dropped }),
  ]
    .filter(Boolean)
    .join(' ')
}

export default function EditRepetitionPage({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={m.repetitions_form_edit_title()}
        breadcrumbs={[{ label: m.repetitions_title(), to: BACK }, { label: m.repetitions_form_edit_title() }]}
      />
      <RepetitionChangeForm
        {...loaderData}
        errors={actionData != null && 'errors' in actionData ? actionData.errors : undefined}
      />
    </div>
  )
}

export { RouteErrorBoundary as ErrorBoundary } from '~/shared/ui/RouteErrorBoundary'
