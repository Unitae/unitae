import { Pencil } from 'lucide-react'
import { Link } from 'react-router'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'

/** « Modifier le planning » (D38): a schedule's structure on its own page. */
export function ScheduleEditLink({
  eventId,
  scheduleId,
  className,
}: {
  eventId: number
  scheduleId: number
  className: string
}) {
  return (
    <Button variant="ghost" size="sm" className={className} asChild>
      <Link to={`/programs/events/${eventId}/schedules/${scheduleId}/edit`}>
        <Pencil />
        {m.programs_schedule_edit()}
      </Link>
    </Button>
  )
}
