import { Avatar, Tag } from '@unitae/ui'
import { Link } from 'react-router'
import { type ActivityMonth, formatActivityMonth } from '~/features/publishers/model/activity-months'
import type { EmergencyGap, PastoralSignal } from '~/features/publishers/model/member-signals'
import {
  type OpenReport,
  opensReport,
  type ReportCell,
  ReportColumnHeading,
  ReportDots,
  ReportStatusCell,
} from '~/features/publishers/ui/GroupReportCells'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { cn } from '~/shared/utils/utils'

import { EmergencyLink, MemberActions } from './GroupMemberActions'

export interface GroupMemberRow {
  id: number
  firstname: string
  lastname: string
  email: string
  /** The last pastoral visit noted, a calendar day stored at UTC midnight. */
  lastPastoralVisitAt: Date | null
  /** The window's months, oldest first; empty for a viewer who does not record the group's reports. */
  reports: ReportCell[]
  signals: PastoralSignal[]
  /** Empty for a viewer who may not see emergency information. */
  emergencyGaps: EmergencyGap[]
}

/** What a label beside the name may say. The last visit is a column of its own. */
type LabelSignal = Exclude<PastoralSignal, { kind: 'last-visit' }>

// What may prompt a visit. Quiet tags, all alike: the words say which is which.
function MemberLabels({ signals, locale, className }: { signals: LabelSignal[]; locale: string; className?: string }) {
  return (
    <div className={cn('flex min-w-0 gap-1', className)}>
      {signals.map(signal => (
        // Cut short, not wrapped, where a long name leaves no room: every row keeps its height.
        <span key={signal.kind} title={signalLabel(signal, locale)} className="flex min-w-0">
          <Tag className="block min-w-0 truncate leading-5">{signalLabel(signal, locale)}</Tag>
        </span>
      ))}
    </div>
  )
}

function signalLabel(signal: LabelSignal, locale: string): string {
  switch (signal.kind) {
    case 'inactive':
      return m.groups_signal_inactive_since({ date: formatActivityMonth(signal.since, locale) })
    case 'new-arrival':
      return m.groups_signal_new_arrival()
    case 'baptism-anniversary':
      return m.groups_signal_baptism_anniversary()
    default: {
      // Every signal has a label: a new kind must get one here before it compiles.
      const unhandled: never = signal
      return unhandled
    }
  }
}

const headClass = 'h-10 whitespace-nowrap border-border border-b px-3 text-left font-medium text-faint text-sm'
const cellClass = 'h-10 border-border border-b px-3 align-middle group-last:border-b-0'

interface GroupMembersTableProps {
  members: GroupMemberRow[]
  reportWindow: ActivityMonth[]
  canManageActivity: boolean
  /** Whether a filed report may be opened for correction; otherwise it shows without opening. */
  canCorrectReports: boolean
  /** Whether the actions column offers to record a pastoral visit (wide tables only, like the column). */
  canRecordVisits: boolean
  canEditPublishers: boolean
  canViewPublishers: boolean
  /** Whether the last pastoral visits have a column: the page's two tables agree, so that their columns line up. */
  showVisits: boolean
  /** The report open in the page's panel. */
  selected: { memberId: number; month: ActivityMonth } | null
  onOpenReport: (memberId: number, month: ActivityMonth, trigger: HTMLElement) => void
  /** The siren: the member's emergency panel. */
  onOpenEmergency: (memberId: number, trigger: HTMLElement) => void
  /** The visit icon: the dialog to note a pastoral visit. */
  onOpenVisit: (member: GroupMemberRow) => void
}

/**
 * A group's publishers, one line each: the name with its pastoral signals as labels and an icon when emergency
 * information is missing, the last visit and, with `canManageActivity`, a dot per month of `reportWindow` and the
 * status of the month being reported; each opens that month's report in the page's panel. Laid out from the table's
 * own width: below 48rem the last visit steps aside; below 42rem (a phone, a tablet beside the sidebar) the actions
 * too, and the dots and the labels go under the name. Without `canViewPublishers` (an overseer on his own group), names do not link to
 * records he cannot open.
 */
export function GroupMembersTable({
  members,
  reportWindow,
  canManageActivity,
  canCorrectReports,
  canRecordVisits,
  canEditPublishers,
  canViewPublishers,
  showVisits,
  selected,
  onOpenReport,
  onOpenEmergency,
  onOpenVisit,
}: GroupMembersTableProps) {
  const locale = getLocale()
  // The month being reported, for a viewer who records the group's reports.
  const reported = canManageActivity ? reportWindow.at(-1) : undefined

  return (
    // Sized from its own width, not the screen's: the sidebar appears at `md`, and the docked panel takes its share.
    <div className="border-border bg-card @container overflow-x-auto rounded-lg border">
      {/* Fixed layout: the page stacks two of these (active, then inactive publishers) and their
          columns line up only if neither sizes them from its own content. */}
      <table className="w-full table-fixed border-collapse text-sm">
        <thead>
          <tr>
            {/* On a wide screen the actions take what is left over, so the dots and the report stay near the name. */}
            <th className={cn(headClass, '@5xl:w-96')}>{m.groups_view_name_column()}</th>
            {reported && (
              <>
                {/* In a narrow table the dots go under the name: the column folds to nothing, so the spans still add up. */}
                <th className={cn(headClass, 'w-40 @max-2xl:w-0 @max-2xl:p-0')}>
                  <span className="@max-2xl:hidden">{m.groups_view_reports_column()}</span>
                </th>
                <th className={cn(headClass, 'w-34 px-2 @2xl:w-40')}>
                  <ReportColumnHeading month={reported} />
                </th>
              </>
            )}
            {showVisits && (
              <th className={cn(headClass, 'w-32 @max-3xl:hidden')}>{m.groups_view_last_visit_column()}</th>
            )}
            {/* Between 48 and 64rem the icons have no column: they cover the hovered row's last visit. */}
            <th className={cn(headClass, 'w-32 p-0 @max-2xl:hidden @5xl:w-auto', showVisits && '@3xl:@max-5xl:w-0')}>
              <span className="sr-only">{m.common_actions()}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {members.map(member => (
            <MemberRow
              key={member.id}
              member={member}
              reported={reported}
              showVisits={showVisits}
              locale={locale}
              canCorrectReports={canCorrectReports}
              canRecordVisits={canRecordVisits}
              canEditPublishers={canEditPublishers}
              canViewPublishers={canViewPublishers}
              selected={selected}
              onOpenReport={onOpenReport}
              onOpenEmergency={onOpenEmergency}
              onOpenVisit={onOpenVisit}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

interface MemberRowProps
  extends Pick<
    GroupMembersTableProps,
    | 'canCorrectReports'
    | 'canRecordVisits'
    | 'canEditPublishers'
    | 'canViewPublishers'
    | 'showVisits'
    | 'selected'
    | 'onOpenReport'
    | 'onOpenEmergency'
    | 'onOpenVisit'
  > {
  member: GroupMemberRow
  /** The month being reported, for a reader who records the group's reports. */
  reported: ActivityMonth | undefined
  locale: string
}

function MemberRow({
  member,
  reported,
  locale,
  canCorrectReports,
  canRecordVisits,
  canEditPublishers,
  canViewPublishers,
  showVisits,
  selected,
  onOpenReport,
  onOpenEmergency,
  onOpenVisit,
}: MemberRowProps) {
  const name = formatPersonName(member)
  const record = `/publishers/${member.id}/view`
  const current = member.reports.at(-1)
  const labels = member.signals.filter(signal => signal.kind !== 'last-visit')
  const visit = member.signals.find(signal => signal.kind === 'last-visit')
  const open: OpenReport = (month, trigger) => onOpenReport(member.id, month, trigger)
  const opensCurrent = reported != null && current != null && opensReport(current, canCorrectReports)
  const isSelected = selected?.memberId === member.id
  // Under the name in a narrow table, in their own column wider up.
  const dots = (
    <ReportDots
      reports={member.reports}
      canCorrect={canCorrectReports}
      selectedMonth={isSelected ? (selected?.month ?? null) : null}
      onOpen={open}
    />
  )
  return (
    <tr
      className={cn(
        'group transition-colors duration-(--u-duration-fast)',
        isSelected ? 'bg-selected' : 'hover:bg-hover',
      )}
    >
      <td className={cellClass}>
        <span className="flex items-center gap-2.5">
          <Avatar name={name} />
          <span className="flex min-w-0 flex-1 flex-col gap-1 @max-2xl:py-2">
            <span className="flex min-w-0 items-center">
              <MemberName
                name={name}
                record={canViewPublishers ? record : null}
                onOpen={opensCurrent && current ? trigger => open(current, trigger) : null}
              />
              {member.emergencyGaps.length > 0 && (
                <EmergencyLink
                  name={name}
                  gaps={member.emergencyGaps}
                  onOpen={trigger => onOpenEmergency(member.id, trigger)}
                />
              )}
              {labels.length > 0 && <MemberLabels signals={labels} locale={locale} className="ml-2 @max-2xl:hidden" />}
            </span>
            {reported && <div className="@2xl:hidden">{dots}</div>}
            {labels.length > 0 && <MemberLabels signals={labels} locale={locale} className="@2xl:hidden" />}
          </span>
        </span>
      </td>
      {reported && (
        <>
          <td className={cn(cellClass, 'px-1.5 @max-2xl:p-0')}>
            <div className="@max-2xl:hidden">{dots}</div>
          </td>
          <td className={cn(cellClass, 'px-2')}>
            {current && <ReportStatusCell report={current} canCorrect={canCorrectReports} onOpen={open} />}
          </td>
        </>
      )}
      {showVisits && (
        <td className={cn(cellClass, 'text-muted-foreground whitespace-nowrap @max-3xl:hidden')}>
          {visit ? formatActivityMonth(visit.on, locale) : <span className="text-faint">—</span>}
        </td>
      )}
      <td className={cn(cellClass, 'relative bg-inherit p-0 @max-2xl:hidden')}>
        <MemberActions
          member={member}
          name={name}
          canRecordVisits={canRecordVisits}
          canViewPublishers={canViewPublishers}
          canEditPublishers={canEditPublishers}
          onOpenVisit={() => onOpenVisit(member)}
        />
      </td>
    </tr>
  )
}

/**
 * The name leads to the publisher's record, on a phone too, for a reader who may open it. For the others (an overseer on
 * his own group) it opens the month being reported when they may, or reads as text.
 */
function MemberName({
  name,
  record,
  onOpen,
}: {
  name: string
  record: string | null
  onOpen: ((trigger: HTMLElement) => void) | null
}) {
  if (record) {
    return (
      <Link
        className="focus-visible:ring-ring max-w-[calc(100%-2rem)] shrink-0 truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-2"
        to={record}
      >
        {name}
      </Link>
    )
  }
  if (onOpen) {
    return (
      <button
        type="button"
        onClick={event => onOpen(event.currentTarget)}
        className="focus-visible:ring-ring max-w-[calc(100%-2rem)] shrink-0 truncate rounded-sm text-left font-medium outline-none focus-visible:ring-2"
      >
        {name}
      </button>
    )
  }
  return <span className="max-w-[calc(100%-2rem)] shrink-0 truncate font-medium">{name}</span>
}
