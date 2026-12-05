import { SegmentedControl } from '@unitae/ui'
import { Plus } from 'lucide-react'
import { Link, useNavigate } from 'react-router'

import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { PageHeader } from '~/shared/ui/PageHeader'

export type EventsDisplay = 'list' | 'calendar'

const PATHS: Record<EventsDisplay, string> = {
  list: '/programs',
  calendar: '/programs/calendar',
}

/**
 * The events pages' header (§6.1, TourB-Calendrier): « Liste / Calendrier » on the title's row, never remembered (user,
 * 2026-12-04: « Évènements » opens the list, where events are prepared and published), and « Nouveau » for who may
 * create.
 */
export function EventsPageHeader({ display, canCreate }: { display: EventsDisplay; canCreate: boolean }) {
  const navigate = useNavigate()
  return (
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
      controls={
        <SegmentedControl
          aria-label={m.programs_display_label()}
          value={display}
          // The library calls this on the pressed choice too: staying put keeps the page's view, weeks and search.
          onValueChange={next => {
            if (next !== display) navigate(PATHS[next])
          }}
          options={[
            { value: 'list', label: m.programs_display_list() },
            { value: 'calendar', label: m.programs_display_calendar() },
          ]}
          className="w-52 max-sm:w-full"
        />
      }
    />
  )
}
