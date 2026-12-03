import { parseWithZod } from '@conform-to/zod/v4'
import { data, Link, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { MAX_WEEKLY_KIND_DAYS } from '~/features/events/model/event-days'
import { repetitionCreationSchema } from '~/features/events/schemas/repetition.schema'
import { canManageAnyProgram, listApplicableTemplates } from '~/features/events/server/events-auth.server'
import { repetitionFormData } from '~/features/events/server/repetition-form.queries'
import { createRepetition } from '~/features/events/server/repetition-writes.server'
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
import { repetitionValuesFrom } from '../_repetition-form.server'
import type { Route } from './+types/new'

export const meta: Route.MetaFunction = () => [{ title: m.repetitions_form_new_title() }]

const BACK = '/programs/repetitions'

function rightsOf(context: Route.LoaderArgs['context']) {
  const permissions = context.get(permissionsContext)
  return {
    can: (permission: Permission) => permissions.has(permission),
    userId: context.get(currentAccountContext).id,
  }
}

/**
 * « Nouvelle règle de récurrence » (spec D55, D56; plan 7d-2d): the kinds the reader may change, « Gérer » every one and a kind's
 * responsible theirs (D54); once one is chosen (`?kind=`), its form.
 */
export function loader({ request, context }: Route.LoaderArgs) {
  const { can, userId } = rightsOf(context)
  const today = dayOf(new Date(), context.get(congregationContext).timezone)
  const chosen = Number(new URL(request.url).searchParams.get('kind'))
  return withScopeFromContext(context, async (db, congregationId) => {
    if (!(await canManageAnyProgram(db, can, userId, congregationId))) throw redirect('/')
    const kinds = await listApplicableTemplates(db, can, userId, congregationId)
    const form =
      Number.isInteger(chosen) && kinds.some(kind => kind.id === chosen)
        ? await repetitionFormData(db, { kindId: chosen, ruleId: null }, congregationId, today)
        : null
    return { kinds, form, today }
  })
}

export async function action({ request, context }: Route.ActionArgs) {
  const { can, userId } = rightsOf(context)
  const today = dayOf(new Date(), context.get(congregationContext).timezone)
  const formData = await request.formData()
  const kindId = Number(formData.get('kindId'))
  const outcome = await withScopeFromContext(context, async (db, congregationId) => {
    if (!Number.isInteger(kindId) || !(await canChangeEventsOfKind(db, can, userId, kindId, congregationId))) {
      throw redirect(BACK)
    }
    const form = await repetitionFormData(db, { kindId, ruleId: null }, congregationId, today)
    if (form == null) throw redirect(BACK)
    const submission = parseWithZod(formData, { schema: repetitionCreationSchema({ wholeDays: form.kind.wholeDays }) })
    if (submission.status !== 'success') return { errors: submission.error ?? {} }
    const parsed = repetitionValuesFrom(formData, form)
    if ('errors' in parsed) return { errors: parsed.errors }
    const { name, startTime, endTime, validUntil, ...rhythm } = submission.value
    const created = await createRepetition(
      db,
      kindId,
      {
        ...rhythm,
        // A kind of whole days has no hours: its repetition takes its habit's, which its events never read.
        startTime: startTime ?? form.kind.habit.startTime,
        endTime: endTime ?? form.kind.habit.endTime,
        validUntil: validUntil ?? null,
        name: name ?? null,
        ...parsed.values,
      },
      { congregationId, actorId: userId },
    )
    if (created == null) throw redirect(BACK)
    if ('refused' in created) {
      return { errors: { '': [m.settings_template_duration_week({ max: MAX_WEEKLY_KIND_DAYS })] } }
    }
    return { created: created.id }
  })
  if ('errors' in outcome) return data({ errors: outcome.errors as Record<string, string[]> }, { status: 400 })
  const session = await getSession(request.headers.get('Cookie'))
  session.flash('success', m.repetitions_flash_created())
  return redirect(`${BACK}?repetition=${outcome.created}`, { headers: { 'Set-Cookie': await commitSession(session) } })
}

export default function NewRepetitionPage({ loaderData, actionData }: Route.ComponentProps) {
  const { kinds, form, today } = loaderData
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={m.repetitions_form_new_title()}
        breadcrumbs={[{ label: m.repetitions_title(), to: BACK }, { label: m.repetitions_form_new_title() }]}
      />
      {form == null ? (
        <KindChoice kinds={kinds} />
      ) : (
        <RepetitionForm key={form.kind.id} form={form} today={today} errors={actionData?.errors} />
      )}
    </div>
  )
}

/** The kinds a new repetition may be of, each opening its form. */
function KindChoice({ kinds }: { kinds: { id: number; name: string }[] }) {
  if (kinds.length === 0) return <p className="m-0 text-muted-foreground">{m.repetitions_form_kind_none()}</p>
  return (
    <section className="flex max-w-3xl flex-col gap-3" aria-labelledby="repetition-kind">
      <div className="flex flex-col gap-1">
        <h2 id="repetition-kind" className="text-h2">
          {m.repetitions_form_kind()}
        </h2>
        <p className="m-0 text-muted-foreground text-sm">{m.repetitions_form_kind_body()}</p>
      </div>
      <ul className="overflow-hidden rounded-lg border border-border bg-card">
        {kinds.map(kind => (
          <li key={kind.id} className="border-border border-b last:border-b-0">
            <Link to={`?kind=${kind.id}`} className="flex min-h-11 items-center px-3.5 text-sm hover:bg-hover">
              {kind.name}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export { RouteErrorBoundary as ErrorBoundary } from '~/shared/ui/RouteErrorBoundary'
