import { FileDown } from 'lucide-react'
import type { ComponentProps } from 'react'
import { schedulePublishAction } from '~/features/events/model/programme-access'
import { ScheduleStatus } from '~/features/events/model/schedule.type'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { ScheduleActions } from './ScheduleActions'
import { ScheduleConflictNotice } from './ScheduleConflictNotice'
import { ScheduleEditLink } from './ScheduleEditLink'
import {
  type EventScheduleView,
  ScheduleResponsibleLine,
  ScheduleStatusBadge,
  ScheduleStatusControl,
  ScheduleTitle,
  scheduleTitle,
} from './ScheduleHeading'

interface ScheduleSectionHeadingInput {
  eventId: number
  schedule: EventScheduleView
  /** The fill line of the section (how many of its slots are held). */
  fill: string
  /** The number of assignments a schedule's deletion or kind change would tell. */
  assignments: number
  unfilled: ComponentProps<typeof ScheduleStatusControl>['unfilled']
  items: ComponentProps<typeof ScheduleConflictNotice>['items']
  /** Where its S-89 slips download from, all in one PDF; none when it has no slip the reader may print. */
  slipsHref?: string
}

/**
 * The heading of one schedule section on an event: its title, its status and « Publier », its S-89 slips,
 * « Modifier le planning », its responsible, and the conflicts it holds. « Modifier le planning » (adding, editing,
 * deleting and reordering its parts or duties) is « Gérer »'s or its template's responsible's (mayChange), never the
 * event's right nor assigning alone.
 */
export function scheduleSectionHeading({
  eventId,
  schedule,
  fill,
  assignments,
  unfilled,
  items,
  slipsHref,
}: ScheduleSectionHeadingInput) {
  const editLink = (className: string) =>
    schedule.mayChange && <ScheduleEditLink eventId={eventId} scheduleId={schedule.id} className={className} />
  // A plain anchor without `download`, for the reason a row's own slip is one (PartRow).
  const slips = (className: string) =>
    slipsHref && (
      <Button variant="ghost" size="sm" className={className} asChild>
        <a href={slipsHref}>
          <FileDown aria-hidden="true" />
          {m.slips_button()}
        </a>
      </Button>
    )
  return {
    title: <ScheduleTitle schedule={schedule} />,
    actions: (
      <>
        <ScheduleStatusControl eventId={eventId} schedule={schedule} fill={fill} unfilled={unfilled} />
        {slips('max-md:hidden')}
        {/* « Modifier le planning »: its structure on its own page, for « Gérer » or its template's responsible. */}
        {editLink('max-md:hidden')}
        {schedule.mayChange && (
          <ScheduleActions
            eventId={eventId}
            schedule={{
              id: schedule.id,
              title: scheduleTitle(schedule),
              published: schedule.status === ScheduleStatus.Published,
            }}
            assignments={assignments}
          />
        )}
      </>
    ),
    // Under the title: on a phone its status (the board's phone layout), and who answers for the schedule. Without a
    // responsible, the line is hidden from md up (PHONE_ONLY_DESCRIPTION), so the desktop header keeps one line.
    description: (
      <>
        <span data-phone-only="" className="md:hidden">
          <ScheduleStatusBadge schedule={schedule} fill={fill} />
        </span>
        {schedule.responsible != null && <ScheduleResponsibleLine schedule={schedule} />}
      </>
    ),
    intro: <ScheduleConflictNotice schedule={schedule} items={items} />,
    // On a phone, the section's buttons (publish, S-89 slips, edit) below the rows, which stay unfolded (the user's
    // choice).
    // Only when there is a button to put there: a reader who can act on nothing gets no empty strip.
    foot: (schedulePublishAction(schedule) != null || schedule.mayChange || slipsHref) && (
      <>
        <ScheduleStatusControl eventId={eventId} schedule={schedule} fill={fill} unfilled={unfilled} placement="foot" />
        {editLink('h-11')}
        {slips('h-11')}
      </>
    ),
  }
}
