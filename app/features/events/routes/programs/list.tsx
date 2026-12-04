import { Plus } from 'lucide-react'
import { Link, redirect, type ShouldRevalidateFunctionArgs } from 'react-router'

import { listWindow, WINDOW_PARAMS } from '~/features/events/model/list-window'
import { eventViewerOf } from '~/features/events/server/event-visibility.server'
import { eventsListRows } from '~/features/events/server/events-list-rows.server'
import { congregationHasProgrammes, listKindChoices } from '~/features/events/server/programme-list.queries'
import { ProgrammeList } from '~/features/events/ui/ProgrammeList'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import logger from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'
import { Button } from '~/shared/ui/button'
import { PageHeader } from '~/shared/ui/PageHeader'
import { dayOf, endOfDay, startOfDay } from '~/shared/utils/calendar-day'

import type { Route } from './+types/list'

export const meta: Route.MetaFunction = () => {
  return [{ title: m.programs_meta_title() }]
}

export function loader({ request, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  if (!permissions.has(Permission.CanViewPrograms)) {
    logger.warn(`Try to load programs. User ID: ${currentUser.id}. Does NOT have rights to access programs.`)
    throw redirect('/')
  }

  const { timezone } = context.get(congregationContext)
  const now = new Date()
  const today = dayOf(now, timezone)
  const window = listWindow(new URL(request.url).searchParams, today)
  const canManage = permissions.has(Permission.CanManagePrograms)
  const canPublish = permissions.has(Permission.CanPublishPrograms)
  const canAssign = permissions.has(Permission.CanAssignProgramParts)
  const can = (permission: Permission) => permissions.has(permission)

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    // Only the events the reader may see (D35): one that is not for them is not listed, nor counted.
    const viewer = await eventViewerOf(context, db)
    const {
      rows: programmes,
      actsOnSchedules,
      kindIds,
    } = await eventsListRows(db, {
      can,
      userId: currentUser.id,
      congregationId,
      viewer,
      from: startOfDay(window.period.from, timezone),
      to: endOfDay(window.period.to, timezone),
      now,
    })
    // « À préparer » for who may fill or publish some schedule; the others read « À venir » (the same weeks).
    const canPrepare = actsOnSchedules || canPublish || canAssign

    // Rows the reader may act on are never hidden behind « no event yet ».
    const hasAnyProgramme =
      programmes.length > 0 ||
      (await congregationHasProgrammes(db, congregationId, {
        viewer,
        // Whoever may act on some draft: the programmes' rights, a kind's responsible, a schedule template's.
        withDrafts: actsOnSchedules || canPublish || canAssign || kindIds.length > 0,
      }))

    return {
      programmes,
      window: canPrepare || window.view !== 'prepare' ? window : { ...window, view: 'upcoming' as const },
      canPrepare,
      kinds: await listKindChoices(db, congregationId, viewer),
      // Whose « Types » filter this browser remembers: each person's own (D66).
      memoryKey: `${congregationId}:${currentUser.id}`,
      today,
      now,
      hasAnyProgramme,
      canCreate: canManage || kindIds.length > 0,
      timeZone: timezone,
    }
  })
}

// The search and the types narrow the loaded list in the page: only another view, more weeks, other dates, or a bulk
// action, reads the database again.
export function shouldRevalidate({
  currentUrl,
  nextUrl,
  formMethod,
  formAction,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  // Asking bulk « Publier » what it will do writes nothing: the list stays as it is.
  if (formAction === '/programs/bulk-release-preview') return false
  if (formMethod != null || currentUrl.pathname !== nextUrl.pathname) return defaultShouldRevalidate
  const windowOf = (url: URL) => WINDOW_PARAMS.map(name => url.searchParams.get(name)).join('|')
  return windowOf(currentUrl) !== windowOf(nextUrl)
}

export default function ProgramListPage({ loaderData }: Route.ComponentProps) {
  const { canCreate } = loaderData
  return (
    <div className="flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={m.programs_page_title()}
        breadcrumbs={[{ label: m.sidebar_programs() }]}
        actions={
          canCreate && (
            <Button asChild size="sm">
              <Link to="/programs/new">
                <Plus aria-hidden="true" />
                {m.programs_new_button()}
              </Link>
            </Button>
          )
        }
      />
      <ProgrammeList {...loaderData} now={new Date(loaderData.now)} />
    </div>
  )
}
