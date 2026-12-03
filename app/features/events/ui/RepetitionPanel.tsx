import { SidePanel, type SidePanelWalk } from '@unitae/ui'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import type { RepetitionGroup, RepetitionRow } from '~/features/events/model/repetitions.type'
import { RepetitionEndDialog } from '~/features/events/ui/RepetitionEndDialog'
import { changeWhat, repetitionTitle } from '~/features/events/ui/repetition-labels'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '~/shared/ui/sheet'
import { formatDay, shortDay } from '~/shared/utils/format-day'

interface RepetitionPanelProps {
  row: RepetitionRow
  kind: RepetitionGroup['kind']
  today: string
  /** The reader may change this repetition: « Gérer », or its kind's responsible (D54, D56). */
  canEdit: boolean
  docked: boolean
  walk?: SidePanelWalk
  onClose: () => void
}

const longDay = (day: string) => formatDay(day, { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * One repetition in the side panel (board TourB-Repetitions, D56): docked beside the list from 1280 px, a sheet below.
 * When it started or starts, until when, its name, its coming events and those changed on their own, and its change to
 * come, and « Modifier » and « Arrêter… » for whoever may change it.
 */
export function RepetitionPanel({ row, kind, today, canEdit, docked, walk, onClose }: RepetitionPanelProps) {
  const title = repetitionTitle(row, kind)
  const body = (
    <div className="flex flex-col gap-4 text-sm">
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2">
        <dt className="text-faint">
          {row.validFrom > today ? m.repetitions_panel_starts() : m.repetitions_panel_since()}
        </dt>
        <dd>{longDay(row.validFrom)}</dd>
        {row.validUntil != null && (
          <>
            <dt className="text-faint">{m.repetitions_panel_until()}</dt>
            <dd>{longDay(row.validUntil)}</dd>
          </>
        )}
        <dt className="text-faint">{m.repetitions_panel_name()}</dt>
        <dd>{row.name ?? <span className="text-muted-foreground">{m.repetitions_panel_name_kind()}</span>}</dd>
        <dt className="text-faint">{m.repetitions_panel_events()}</dt>
        <dd>
          {row.upcomingEvents === 0
            ? m.repetitions_panel_no_events()
            : [
                m.repetitions_upcoming({ count: row.upcomingEvents }),
                row.ownEvents > 0 ? m.repetitions_upcoming_own({ count: row.ownEvents }) : null,
              ]
                .filter(Boolean)
                .join(', ')}
        </dd>
      </dl>
      {row.next != null && (
        <p className="bg-brand-soft m-0 rounded-md px-3 py-2.5">
          <b className="font-medium">{m.repetitions_panel_change({ day: shortDay(row.next.validFrom, today) })}</b>{' '}
          {changeWhat(row)}
          {canEdit && (
            <Link
              to={`/programs/repetitions/${row.next.id}/edit`}
              className="mt-1 block text-brand-text underline-offset-4 hover:underline"
            >
              {m.repetitions_panel_change_edit()}
            </Link>
          )}
        </p>
      )}
      {canEdit && !row.ended && <RepetitionActions key={row.id} row={row} title={title} today={today} />}
    </div>
  )

  if (docked) {
    return (
      <SidePanel
        title={title}
        description={kind.name}
        closeLabel={m.common_close()}
        onClose={onClose}
        walk={walk}
        className="xl:w-[380px] xl:shrink-0"
      >
        {body}
      </SidePanel>
    )
  }
  return (
    <Sheet open onOpenChange={next => !next && onClose()}>
      <SheetContent className="sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="pr-10">{title}</SheetTitle>
          <SheetDescription>{kind.name}</SheetDescription>
        </SheetHeader>
        <div className="overflow-y-auto px-4 pb-4">{body}</div>
      </SheetContent>
    </Sheet>
  )
}

/** « Modifier », and « Arrêter… » or « Changer la fin… » once it has one (D78). */
function RepetitionActions({ row, title, today }: { row: RepetitionRow; title: string; today: string }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const ending = row.chainEnd != null
  return (
    <div className="flex flex-wrap gap-2">
      <Button asChild size="sm">
        <Link to={`/programs/repetitions/${row.id}/edit`}>{m.repetitions_panel_edit()}</Link>
      </Button>
      <Button
        ref={trigger}
        type="button"
        size="sm"
        variant="ghost"
        className={ending ? undefined : 'text-danger-text'}
        onClick={() => setOpen(true)}
      >
        {ending ? m.repetitions_panel_change_end() : m.repetitions_panel_stop()}
      </Button>
      {/* The dialog's keys stay its own: drawn elsewhere, it is still inside the panel, whose arrows walk the list. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the keys of the dialog inside it */}
      <div className="contents" onKeyDown={event => event.stopPropagation()}>
        <RepetitionEndDialog
          ruleId={row.id}
          title={title}
          today={today}
          ending={ending}
          open={open}
          onOpenChange={setOpen}
          trigger={trigger}
        />
      </div>
    </div>
  )
}
