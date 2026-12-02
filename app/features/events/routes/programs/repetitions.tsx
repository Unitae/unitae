import { redirect } from 'react-router'
import { canManageAnyProgram } from '~/features/events/server/events-auth.server'
import { hasEndedRepetitions, listRepetitions } from '~/features/events/server/repetitions.queries'
import { responsibleKindIds } from '~/features/events/server/schedule-rights.server'
import { RepetitionsScreen } from '~/features/events/ui/RepetitionsScreen'
import { HelpEntryButton } from '~/features/help'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'
import { dayOf } from '~/shared/utils/calendar-day'
import type { Route } from './+types/repetitions'

export const meta: Route.MetaFunction = () => [{ title: m.repetitions_meta_title() }]

/**
 * « Répétitions » (spec D56, plan 7d-2c): « Gérer » sees every kind's repetitions, a kind's own responsible theirs; a
 * schedule's responsible has no access (D28, D50 gone). Read only until the repetition form (7d-2d).
 */
export function loader({ request, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const can = (permission: Permission) => permissions.has(permission)
  const { id: userId } = context.get(currentAccountContext)
  const { timezone } = context.get(congregationContext)
  const showsEnded = new URL(request.url).searchParams.get('ended') === '1'

  return withScopeFromContext(context, async (db, congregationId) => {
    if (!(await canManageAnyProgram(db, can, userId, congregationId))) throw redirect('/')
    const own = await responsibleKindIds(db, userId, congregationId)
    const today = dayOf(new Date(), timezone)
    const kinds = can(Permission.CanManagePrograms) ? null : own
    const groups = await listRepetitions(db, { congregationId, today, kinds, includeEnded: showsEnded })
    return {
      groups,
      today,
      showsEnded,
      // With none in force, the « terminées » switch stays while some have ended; with none at all, the empty state.
      hasEnded: await hasEndedRepetitions(db, { congregationId, today, kinds }),
      // Réglages › Types d’évènement opens to its managers for every kind, to a kind's responsible for theirs (D70).
      settingsKinds: can(Permission.CanManageProgramTemplates) ? ('all' as const) : own,
    }
  })
}

export default function RepetitionsPage({ loaderData }: Route.ComponentProps) {
  return <RepetitionsScreen page={loaderData} help={<HelpEntryButton slug="repetitions" />} />
}

// Opening, closing or swapping the « ? » article changes only `?help=`: the page keeps its data.
export { skipRevalidationForHelpPanel as shouldRevalidate } from '~/features/help'

export { RouteErrorBoundary as ErrorBoundary } from '~/shared/ui/RouteErrorBoundary'
