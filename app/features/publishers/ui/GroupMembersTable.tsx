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

import { MemberActions } from './GroupMemberActions'
import { MemberNameCell } from './GroupMemberName'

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
 * A group's publishers, one row each: the name with its pastoral signals as labels and an icon when emergency
 * information is missing, the last visit and, with `canManageActivity`, a dot per month of `reportWindow` and the
 * status of the month being reported. A dot or a status opens its month's report in the page's panel, when the reader
 * may (`opensReport`). Laid out from the table's own width: below 64rem the actions cover the last visit on hover;
 * below 48rem the last visit goes, and the labels move under the name; below 42rem (a phone, a tablet, a laptop with
 * the panel docked) the actions go too, and the dots move under the name. Without `canViewPublishers` (an overseer or
 * assistant on his own group), names do not link to records he cannot open.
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
    <div className="@container overflow-x-auto rounded-lg border border-border bg-card">
      {/* Fixed layout: the page stacks two of these (active, then inactive publishers) and their
          columns line up only if neither sizes them from its own content. */}
      <table className="w-full table-fixed border-collapse text-sm">
        <thead>
          <tr>
            {/* On a wide screen the actions take what is left over, so the dots and the report stay near the name. */}
            <th className={cn(headClass, '@5xl:w-96')}>{m.groups_view_name_column()}</th>
            {reported && (
              <>
                {/* In a narrow table the dots go under the name, and their column folds to nothing. */}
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
            {/* Between 48 and 64rem, when the last visits show, the icons have no column: they cover the hovered row's. */}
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
  const current = member.reports.at(-1)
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
        <MemberNameCell
          member={member}
          name={name}
          record={canViewPublishers ? `/publishers/${member.id}/view` : null}
          onOpenReport={opensCurrent && current ? trigger => open(current, trigger) : null}
          onOpenEmergency={trigger => onOpenEmergency(member.id, trigger)}
          dots={reported ? dots : null}
        />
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
