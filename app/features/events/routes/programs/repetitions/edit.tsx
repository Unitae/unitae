import { parseWithZod } from '@conform-to/zod/v4'
import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { repetitionValuesSchema } from '~/features/events/schemas/repetition.schema'
import { repetitionFormData } from '~/features/events/server/repetition-form.queries'
import { updateRepetitionValues } from '~/features/events/server/repetition-writes.server'
import { canChangeEventsOfKind } from '~/features/events/server/schedule-rights.server'
import { RepetitionForm } from '~/features/events/ui/RepetitionForm'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import type { Permission } from '~/shared/types/permission'
import { PageHeader } from '~/shared/ui/PageHeader'
import { dayOf } from '~/shared/utils/calendar-day'
import { requireParamId } from '~/shared/utils/params.server'
import { repetitionValuesFrom } from '../_repetition-form.server'
import type { Route } from './+types/edit'

export const meta: Route.MetaFunction = () => [{ title: m.repetitions_form_edit_title() }]

const BACK = '/programs/repetitions'

/** The repetition and its form, for « Gérer » or its kind's responsible (D54, D56); anyone else goes back to the list. */
async function formOf(context: Route.LoaderArgs['context'], ruleId: number) {
  const permissions = context.get(permissionsContext)
  const can = (permission: Permission) => permissions.has(permission)
  const userId = context.get(currentAccountContext).id
  return withScopeFromContext(context, async (db, congregationId) => {
    const form = await repetitionFormData(db, { kindId: null, ruleId }, congregationId)
    if (form == null || !(await canChangeEventsOfKind(db, can, userId, form.kind.id, congregationId))) {
      throw redirect(BACK)
    }
    return { form, userId }
  })
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const { form } = await formOf(context, requireParamId(params.ruleId))
  return { form, today: dayOf(new Date(), context.get(congregationContext).timezone) }
}

/** Changes the repetition's name, answers and people, for the events it creates from then on (plan 7d-2d). */
export async function action({ request, params, context }: Route.ActionArgs) {
  const ruleId = requireParamId(params.ruleId)
  const { form, userId } = await formOf(context, ruleId)
  const formData = await request.formData()
  const submission = parseWithZod(formData, { schema: repetitionValuesSchema })
  if (submission.status !== 'success') {
    return data({ errors: (submission.error ?? {}) as Record<string, string[]> }, { status: 400 })
  }
  const parsed = repetitionValuesFrom(formData, form)
  if ('errors' in parsed) return data({ errors: parsed.errors }, { status: 400 })
  await withScopeFromContext(context, (db, congregationId) =>
    updateRepetitionValues(
      db,
      ruleId,
      { name: submission.value.name ?? null, ...parsed.values },
      { congregationId, actorId: userId },
    ),
  )
  const session = await getSession(request.headers.get('Cookie'))
  session.flash('success', m.repetitions_flash_saved())
  return redirect(`${BACK}?repetition=${ruleId}`, { headers: { 'Set-Cookie': await commitSession(session) } })
}

export default function EditRepetitionPage({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={m.repetitions_form_edit_title()}
        breadcrumbs={[{ label: m.repetitions_title(), to: BACK }, { label: m.repetitions_form_edit_title() }]}
      />
      <RepetitionForm form={loaderData.form} today={loaderData.today} errors={actionData?.errors} />
    </div>
  )
}

export { RouteErrorBoundary as ErrorBoundary } from '~/shared/ui/RouteErrorBoundary'
