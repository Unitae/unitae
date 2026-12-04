import { redirect, type ShouldRevalidateFunctionArgs } from 'react-router'

import { calendarWeek, mergedGroups } from '~/features/events/model/week-calendar'
import { eventViewerOf } from '~/features/events/server/event-visibility.server'
import { eventsListRows } from '~/features/events/server/events-list-rows.server'
import { groupAudiences, listKindChoices } from '~/features/events/server/programme-list.queries'
import { EventsCalendar } from '~/features/events/ui/EventsCalendar'
import { EventsPageHeader } from '~/features/events/ui/EventsPageHeader'
import { onlyHelpPanelChanged } from '~/features/help'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import logger from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'
import { addDays, dayOf, endOfDay, startOfDay } from '~/shared/utils/calendar-day'

import type { Route } from './+types/calendar'

export const meta: Route.MetaFunction = () => {
  return [{ title: m.programs_calendar_meta_title() }]
}

/** The week's events (§6.1): the list's own rows, so the calendar shows exactly what the list would, for this reader. */
export function loader({ request, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  if (!permissions.has(Permission.CanViewPrograms)) {
    logger.warn(`Try to load the events calendar. User ID: ${currentUser.id}. Does NOT have rights to access programs.`)
    throw redirect('/')
  }

  const { timezone } = context.get(congregationContext)
  const now = new Date()
  const today = dayOf(now, timezone)
  const monday = calendarWeek(new URL(request.url).searchParams.get('week'), today)
  const can = (permission: Permission) => permissions.has(permission)

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    // Only the events the reader may see (D35), as the list reads them.
    const viewer = await eventViewerOf(context, db)
    const { rows, kindIds } = await eventsListRows(db, {
      can,
      userId: currentUser.id,
      congregationId,
      viewer,
      from: startOfDay(monday, timezone),
      to: endOfDay(addDays(monday, 6), timezone),
      now,
    })
    const audiences = await groupAudiences(
      db,
      rows.map(row => row.id),
      congregationId,
    )
    return {
      events: rows,
      // The groups of the events for groups that merge into one block (§6.1), and of no event shown alone (D81).
      groups: [...mergedGroups(rows, audiences)],
      monday,
      today,
      kinds: await listKindChoices(db, congregationId, viewer),
      // The list's « Types » memory: one filter per person for both (D66).
      memoryKey: `${congregationId}:${currentUser.id}`,
      canCreate: can(Permission.CanManagePrograms) || kindIds.length > 0,
      timeZone: timezone,
    }
  })
}

// The types narrow the loaded week in the page: only another week reads the database again.
export function shouldRevalidate(args: ShouldRevalidateFunctionArgs) {
  if (onlyHelpPanelChanged(args)) return false
  const { currentUrl, nextUrl, formMethod, defaultShouldRevalidate } = args
  if (formMethod != null || currentUrl.pathname !== nextUrl.pathname) return defaultShouldRevalidate
  return currentUrl.searchParams.get('week') !== nextUrl.searchParams.get('week')
}

export default function EventsCalendarPage({ loaderData }: Route.ComponentProps) {
  return (
    <div className="flex max-w-6xl flex-col gap-4">
      <EventsPageHeader display="calendar" canCreate={loaderData.canCreate} />
      <EventsCalendar {...loaderData} />
    </div>
  )
}
