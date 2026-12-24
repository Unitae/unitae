import { CalendarClock, CalendarPlus } from 'lucide-react'
import { Link } from 'react-router'

import type { UpcomingAssignment } from '~/features/dashboard/server/get-upcoming-assignments.server'
import {
  DashboardSection,
  PanelEmpty,
  PanelError,
  panelLinkRowClass,
  panelRowClass,
} from '~/features/dashboard/ui/DashboardSection'
import { formatMeetingWhen } from '~/features/dashboard/ui/dashboard-format'
import { partReaderLabel, partSpeakerLabel } from '~/features/events/model/part-labels'
import * as m from '~/i18n/paraglide/messages'
import { DateChip } from '~/shared/ui/DateChip'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { cn } from '~/shared/utils/utils'

function roleLabel(assignment: UpcomingAssignment): string {
  if (assignment.role === 'service') return m.dashboard_upcoming_assignments_service()
  if (assignment.role === 'reader') return partReaderLabel(assignment)
  return partSpeakerLabel(assignment)
}

/**
 * The viewer's next programme assignments, each behind the shared date chip. An assignment without a link (the viewer
 * may not open the board) reads the same, and goes nowhere.
 */
export function UpcomingAssignmentsSection({
  assignments,
  timeZone,
  needsCalendar,
  canViewBoard,
}: {
  assignments: UpcomingAssignment[] | null
  timeZone: string
  /** No calendar subscription yet: offer it, once, here where it helps. */
  needsCalendar: boolean
  /** Whether the board is open to the viewer: « View the program » leads there. */
  canViewBoard: boolean
}) {
  const hasItems = assignments != null && assignments.length > 0
  return (
    <DashboardSection
      title={m.dashboard_upcoming_assignments()}
      link={hasItems && canViewBoard ? { to: '/board', label: m.dashboard_assignments_link() } : undefined}
    >
      {assignments == null ? (
        <PanelError />
      ) : assignments.length === 0 ? (
        <PanelEmpty
          icon={CalendarClock}
          title={m.dashboard_upcoming_assignments_empty()}
          description={m.dashboard_upcoming_assignments_empty_hint()}
        />
      ) : (
        <ul>
          {assignments.map(assignment => (
            <li key={assignment.key} className="border-border border-b last:border-b-0">
              {assignment.link != null ? (
                <Link to={assignment.link} className={cn(panelLinkRowClass, 'gap-3.5 border-b-0 py-2.5')}>
                  <AssignmentContent assignment={assignment} timeZone={timeZone} />
                </Link>
              ) : (
                <div className={cn(panelRowClass, 'gap-3.5 border-b-0 py-2.5')}>
                  <AssignmentContent assignment={assignment} timeZone={timeZone} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {needsCalendar && (
        <Link to="/me/profile#calendar-feed" className={cn(panelLinkRowClass, 'border-t text-sm')}>
          <CalendarPlus aria-hidden="true" className="size-4 shrink-0 text-brand-text" />
          <span className="min-w-0 flex-1">{m.dashboard_calendar_prompt()}</span>
          <span className="shrink-0 font-medium text-brand-text text-xs">{m.dashboard_calendar_prompt_action()}</span>
        </Link>
      )}
    </DashboardSection>
  )
}

function AssignmentContent({ assignment, timeZone }: { assignment: UpcomingAssignment; timeZone: string }) {
  return (
    <>
      <DateChip date={assignment.eventStartDate} timeZone={timeZone} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate font-medium text-sm">
          {assignment.name}
          <span className="font-normal text-faint"> · {roleLabel(assignment)}</span>
        </span>
        {assignment.partner != null && (
          <span className="truncate text-muted-foreground text-xs">
            {m.dashboard_assignment_partner({ name: formatPersonName(assignment.partner) })}
          </span>
        )}
        {assignment.group != null && (
          <span className="truncate text-muted-foreground text-xs">
            {m.assignment_your_group({ group: formatGroupName(assignment.group) })}
          </span>
        )}
        <span className="truncate text-faint text-xs">
          {assignment.eventName} ·{' '}
          {formatMeetingWhen(assignment.eventStartDate, timeZone, {
            allDay: assignment.eventAllDay,
            endDate: assignment.eventEndDate,
          })}
        </span>
        {assignment.topic && <span className="truncate text-faint text-xs">{assignment.topic}</span>}
      </span>
    </>
  )
}
