import { PeriodStepper, SidePanel } from '@unitae/ui'
import { Download, Eye, Plus } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import { type AddableKind, suggestedMeeting } from '~/features/attendance/model/attendance-adding'
import type { AttendanceEntry, AttendanceViewer } from '~/features/attendance/model/attendance-entry'
import {
  type AttendanceView,
  attendanceMonths,
  countToComplete,
  FIRST_SERVICE_YEAR,
  type OverviewMeeting,
} from '~/features/attendance/model/attendance-overview'
import { AddMeetingDialog, type AddMeetingStart } from '~/features/attendance/ui/AddMeetingDialog'
import { AttendanceExportDialog } from '~/features/attendance/ui/AttendanceExportDialog'
import { AttendanceMeetingList } from '~/features/attendance/ui/AttendanceMeetingList'
import { AttendanceOverview } from '~/features/attendance/ui/AttendanceOverview'
import { AttendancePanel } from '~/features/attendance/ui/AttendancePanel'
import { RemoveMeetingMenu } from '~/features/attendance/ui/RemoveMeetingMenu'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Button } from '~/shared/ui/button'
import { EmptyState } from '~/shared/ui/EmptyState'
import { useSideEditor } from '~/shared/ui/hooks/use-side-editor'
import { ListWithPanel, sidePanelWalk } from '~/shared/ui/ListWithPanel'
import { PageHeader } from '~/shared/ui/PageHeader'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '~/shared/ui/sheet'
import { DiscardChangesDialog } from '~/shared/ui/UnsavedChangesDialog'
import { formatEventDate, formatEventTime } from '~/shared/utils/event-time'

export type YearMeeting = OverviewMeeting & AttendanceEntry & { hasSchedules: boolean }

interface AttendanceYearScreenProps {
  meetings: YearMeeting[]
  previous: OverviewMeeting[]
  serviceYear: number
  currentServiceYear: number
  today: string
  now: Date
  viewer: Omit<AttendanceViewer, 'now'>
  /** Some template counts its attendance; without one the page says how to start. */
  counting: boolean
  canManageTemplates: boolean
  /** The service years the export dialog offers, newest first. */
  exportYears: number[]
  /** The types "Add a meeting" offers: empty for whoever does not correct attendance. */
  addable: AddableKind[]
  /** The « ? » that opens this page's help article, in the header's help slot. */
  help?: ReactNode
}

const yearLabel = (serviceYear: number) => `${serviceYear}–${serviceYear + 1}`

/**
 * The attendance page for whoever may read it: the service year's figures, its meetings by month, and one meeting's
 * counts beside the list — editable for whoever may change them.
 */
export function AttendanceYearScreen(props: AttendanceYearScreenProps) {
  const { meetings, previous, serviceYear, currentServiceYear, today, now, counting } = props
  const timeZone = props.viewer.timeZone
  const viewer = { ...props.viewer, now }
  const [view, setView] = useState<AttendanceView>('all')
  const [exporting, setExporting] = useState(false)
  // "Add a meeting": what the dialog opens on, null while it is closed.
  const [adding, setAdding] = useState<AddMeetingStart | null>(null)
  // Asked for while counts typed in the open panel are not saved: the dialog waits until the panel has closed, as the
  // meeting it adds may be in another year, whose page would drop them.
  const [waiting, setWaiting] = useState<AddMeetingStart | null>(null)
  const canAdd = props.viewer.canCorrect && props.addable.length > 0
  const months = attendanceMonths({ meetings, now, timeZone, view })
  // The most recent month open, the others folded. The route keys this screen by year: another year starts afresh.
  const [open, setOpen] = useState<Set<string>>(() => new Set(months[0] ? [months[0].key] : []))
  const toggle = (key: string) =>
    setOpen(current => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const toComplete = countToComplete(meetings, now, timeZone)
  const panel = useSideEditor<'meeting'>(target => meetings.some(meeting => meeting.eventId === target.id))
  function startAdding(start: AddMeetingStart) {
    if (!panel.dirty) return setAdding(start)
    setWaiting(start)
    panel.request(null)
  }
  // The panel closed, its changes dropped: the dialog asked for opens now. Kept open ("Stay"): the dialog is not opened.
  useEffect(() => {
    if (waiting == null) return
    if (panel.target == null) setAdding(waiting)
    else if (panel.discard.open) return
    setWaiting(null)
  }, [waiting, panel.target, panel.discard.open])
  const selected = panel.target ? meetings.find(meeting => meeting.eventId === panel.target?.id) : undefined
  // ↑ ↓ walk the meetings the list shows, in its order: never into a folded month.
  const order = months
    .filter(month => view !== 'all' || open.has(month.key))
    .flatMap(month => month.rows.flatMap(row => (row.type === 'meeting' ? [row.eventId] : [])))
  const walk = panel.walk('meeting', order)
  const locale = getLocale()
  // A meeting just added: open beside the list, its month unfolded, then the address forgets it.
  const [params, setParams] = useSearchParams()
  const added = Number(params.get('meeting'))
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to the address naming a meeting only
  useEffect(() => {
    if (!params.has('meeting')) return
    const meeting = meetings.find(candidate => candidate.eventId === added)
    if (meeting != null) {
      setOpen(current => new Set([...current, meeting.day.slice(0, 7)]))
      // Asked first, like any other: counts typed in the open panel and not saved are never dropped silently.
      panel.request({ kind: 'meeting', id: meeting.eventId, trigger: null })
    }
    setParams(
      current => {
        current.delete('meeting')
        return current
      },
      { replace: true, preventScrollReset: true },
    )
  }, [added, meetings])
  const longDay = (meeting: YearMeeting) =>
    formatEventDate(meeting.startDate, timeZone, locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  const removeMenu = (meeting: YearMeeting) =>
    props.viewer.canCorrect ? <RemoveMeetingMenu meeting={meeting} date={longDay(meeting)} /> : undefined
  const when = (meeting: YearMeeting) =>
    `${formatEventDate(meeting.startDate, timeZone, locale, { weekday: 'long', day: 'numeric', month: 'long' })} · ${formatEventTime(meeting.startDate, timeZone, locale)}`

  const header = (
    <PageHeader
      title={m.attendance_page_title()}
      breadcrumbs={[{ label: m.attendance_page_title() }]}
      help={props.help}
      actions={
        counting && (
          <>
            <Button variant="outline" size="sm" onClick={() => setExporting(true)}>
              <Download aria-hidden="true" />
              <span className="max-sm:sr-only">{m.attendance_export()}</span>
            </Button>
            {canAdd && (
              <Button size="sm" onClick={() => startAdding({})}>
                <Plus aria-hidden="true" />
                <span className="max-sm:sr-only">{m.attendance_add_button()}</span>
              </Button>
            )}
          </>
        )
      }
      controls={
        <PeriodStepper
          label={m.attendance_year({ label: yearLabel(serviceYear) })}
          previous={{
            label: m.attendance_year_previous(),
            href: `?year=${serviceYear - 1}`,
            disabled: serviceYear <= FIRST_SERVICE_YEAR,
          }}
          next={{
            label: m.attendance_year_next(),
            href: `?year=${serviceYear + 1}`,
            disabled: serviceYear >= currentServiceYear,
          }}
          renderLink={({ href, ...rest }) => <Link to={href} {...rest} />}
          labelWidth={200}
        />
      }
    />
  )

  if (!counting) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <EmptyState
          icon={Eye}
          title={m.attendance_empty_title()}
          description={m.attendance_empty_body()}
          action={
            props.canManageTemplates ? (
              <Button asChild variant="outline">
                <Link to="/settings/templates">{m.attendance_empty_action()}</Link>
              </Button>
            ) : undefined
          }
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {header}
      <AttendanceOverview
        meetings={meetings}
        previous={previous}
        serviceYear={serviceYear}
        today={today}
        now={now}
        timeZone={timeZone}
      />
      <ListWithPanel
        onPanelKeyDown={walk?.onKeyDown}
        panel={
          panel.docked &&
          selected && (
            <AttendancePanel
              key={selected.eventId}
              entry={selected}
              viewer={viewer}
              formRef={panel.formRef}
              frame={(body, footer) => (
                <SidePanel
                  title={selected.name}
                  description={when(selected)}
                  closeLabel={m.common_close()}
                  onClose={() => panel.request(null)}
                  returnFocus={panel.target?.trigger}
                  footer={footer}
                  actions={removeMenu(selected)}
                  walk={sidePanelWalk(walk, {
                    previous: m.attendance_panel_previous(),
                    next: m.attendance_panel_next(),
                  })}
                >
                  {body}
                </SidePanel>
              )}
            />
          )
        }
      >
        <AttendanceMeetingList
          months={months}
          view={view}
          onViewChange={setView}
          toComplete={toComplete}
          selectedId={selected?.eventId ?? null}
          onSelect={(meeting, trigger) => panel.request({ kind: 'meeting', id: meeting.eventId, trigger })}
          timeZone={timeZone}
          open={open}
          onToggle={toggle}
          canComplete={props.viewer.canCorrect}
          onAddOff={
            canAdd ? row => startAdding(suggestedMeeting(props.addable, row.kind, row.monday) ?? {}) : undefined
          }
        />
      </ListWithPanel>
      {adding != null && (
        <AddMeetingDialog
          key={`${adding.templateId ?? ''}-${adding.day ?? ''}`}
          open
          onClose={() => setAdding(null)}
          kinds={props.addable}
          today={today}
          start={adding}
        />
      )}
      <AttendanceExportDialog
        open={exporting}
        onOpenChange={setExporting}
        years={props.exportYears}
        defaultYear={serviceYear}
      />
      <DiscardChangesDialog
        {...panel.discard}
        description={m.common_discard_changes_description()}
        discardLabel={m.common_discard_changes_confirm()}
      />
      {!panel.docked && (
        <Sheet open={selected != null} onOpenChange={next => !next && panel.close()}>
          <SheetContent className="sm:max-w-md">
            {selected && (
              <>
                <SheetHeader>
                  <div className="flex items-center gap-2 pr-10">
                    <SheetTitle className="flex-1">{selected.name}</SheetTitle>
                    {removeMenu(selected)}
                  </div>
                  <SheetDescription>{when(selected)}</SheetDescription>
                </SheetHeader>
                <AttendancePanel
                  key={selected.eventId}
                  entry={selected}
                  viewer={viewer}
                  frame={(body, footer) => (
                    <div className="flex flex-col gap-4 px-4 pb-4">
                      {body}
                      {footer && <div className="flex justify-end">{footer}</div>}
                    </div>
                  )}
                />
              </>
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  )
}
