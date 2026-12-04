import { Plus } from 'lucide-react'
import { Link, redirect, type ShouldRevalidateFunctionArgs } from 'react-router'

import { listWindow, WINDOW_PARAMS } from '~/features/events/model/list-window'
import { listRow } from '~/features/events/model/programme-list-row'
import { publishActionsFor, publishableScheduleIds } from '~/features/events/server/event-publishing.server'
import { eventViewerOf } from '~/features/events/server/event-visibility.server'
import {
  congregationHasProgrammes,
  listKindChoices,
  listProgrammes,
  repeatedEventIds,
  scheduleSlotCounts,
} from '~/features/events/server/programme-list.queries'
import { answersForASchedule, scheduleRightsFor } from '~/features/events/server/schedule-rights.server'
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
    const items = await listProgrammes(db, {
      congregationId,
      viewer,
      from: startOfDay(window.period.from, timezone),
      to: endOfDay(window.period.to, timezone),
    })
    const ids = items.map(item => item.id)
    // Each event by its schedules' rules, as its own page and routes decide (plan §10); `kindIds`, the kinds whose own
    // responsible the reader is (D54), also says who may create.
    const { rightsOf, kindIds } = await scheduleRightsFor(db, can, currentUser.id, items, congregationId)
    // « Tout publier » / « Tout retirer » by the reader's schedules (D43, D52); a bare event by its own rule (D46).
    const actionsOf = await publishActionsFor(
      db,
      can,
      currentUser.id,
      items,
      congregationId,
      id => rightsOf.get(id)?.canPublish === true,
    )
    const slotsOf = await scheduleSlotCounts(db, ids, congregationId)
    const repeated = await repeatedEventIds(db, ids, congregationId)
    const publishable = await publishableScheduleIds(db, can, currentUser.id, ids, congregationId)
    // « Gérer », or a schedule template's responsible: may act on some draft, and add a schedule to an event (D39).
    const actsOnSchedules = canManage || (await answersForASchedule(db, currentUser.id, congregationId))
    // « À préparer » for who may fill or publish some schedule; the others read « À venir » (the same weeks).
    const canPrepare = actsOnSchedules || canPublish || canAssign

    // Only what the page shows: the row's own fields (its kind by id, for « Types »), the schedules the reader sees, the
    // absences for who may reassign them.
    const programmes = items.flatMap(item => {
      const rights = rightsOf.get(item.id)
      if (rights == null) throw new Error(`No rights for programme ${item.id}`)
      const row = listRow({
        event: {
          ...item,
          kind: item.kind && item.templateId != null ? { id: item.templateId, ...item.kind } : null,
          repeated: repeated.has(item.id),
        },
        schedules: slotsOf.get(item.id) ?? [],
        rights,
        publishable,
        mayAddSchedule: actsOnSchedules,
        actions: {
          canRelease: actionsOf.get(item.id)?.canRelease === true,
          canUnrelease: actionsOf.get(item.id)?.canUnrelease === true,
        },
        now,
      })
      return row == null ? [] : [row]
    })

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
      kinds: await listKindChoices(
        db,
        congregationId,
        programmes.flatMap(row => (row.kind == null ? [] : [row.kind.id])),
      ),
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
