import { useState } from 'react'
import { redirect } from 'react-router'
import { eventViewerOf } from '~/features/events/index.server'
import { HelpEntryButton } from '~/features/help'
import { toServiceYear } from '~/features/publishers'
import { earliestDeparture } from '~/features/publishers/model/departure-date'
import { reportAccess } from '~/features/publishers/model/group-activity-access'
import { personKindOf } from '~/features/publishers/model/person-kind'
import { ageOn, anonymisationDate } from '~/features/publishers/model/publisher-record'
import { publisherRecordRights } from '~/features/publishers/model/publisher-record-access'
import { getPublisherRecord } from '~/features/publishers/server/publisher-record.queries'
import { pioneerProfileLabel } from '~/features/publishers/ui/PioneerActivitySection'
import { RecordActions } from '~/features/publishers/ui/RecordActions'
import { RecordActivity } from '~/features/publishers/ui/RecordActivity'
import { RecordColumns } from '~/features/publishers/ui/RecordColumns'
import { RecordProgramme, RecordTerritories } from '~/features/publishers/ui/RecordEngagements'
import { RecordFacts } from '~/features/publishers/ui/RecordFacts'
import { RecordHeader, RecordQuickContacts, RecordStatusNote } from '~/features/publishers/ui/RecordHeader'
import { RecordPioneerService } from '~/features/publishers/ui/RecordPioneerService'
import { useRecordEditor } from '~/features/publishers/ui/use-record-editor'
import { VisitDialog, type VisitTarget } from '~/features/publishers/ui/VisitDialog'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { DEFAULT_RETENTION_MONTHS } from '~/shared/constants/limits'
import type { MemberId } from '~/shared/types/branded'
import { Permission } from '~/shared/types/permission'
import { useOpenParam } from '~/shared/ui/hooks/use-open-param'
import { PageTopbar } from '~/shared/ui/PageTopbar'
import { dayOf } from '~/shared/utils/calendar-day'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { requireParamId } from '~/shared/utils/params.server'
import { zonedNow } from '~/shared/utils/zoned-now'

import { loadRecordBlocks } from './_record-blocks.server'
import type { Route } from './+types/publisher'

export const meta: Route.MetaFunction = ({ loaderData }) => [
  { title: loaderData ? `${formatPersonName(loaderData.record)} - Unitae` : 'Unitae' },
]

// The publisher record. Every block is loaded behind the right of the page it comes from (publisherRecordRights), so
// the record never carries more than those pages would: reports, emergency flags and enrolments are separate reads.
export function loader({ request, params, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  if (!permissions.has(Permission.CanViewPublishers)) throw redirect('/')
  const currentUser = context.get(currentAccountContext)
  const { timezone: timeZone } = context.get(congregationContext)
  const publisherId = requireParamId<MemberId>(params.publisherId, '/publishers')
  const clock = new Date()
  const now = zonedNow(timeZone, clock)
  const today = dayOf(clock, timeZone)
  const serviceYear = toServiceYear(now.getMonth(), now.getFullYear())
  // The pioneer section steps through service years on its own (`?sy=`); the rest of the record stays on this one.
  const requestedYear = Number(new URL(request.url).searchParams.get('sy'))
  const pioneerYear = Number.isInteger(requestedYear) && requestedYear > 2000 ? requestedYear : serviceYear

  return withScopeFromContext(context, async (db, congregationId) => {
    const withLogin = permissions.has(Permission.CanManagePublishers)
    const record = await getPublisherRecord(db, publisherId, congregationId, { withLogin })
    if (!record) throw redirect('/publishers')

    const member = currentUser.member
    const rights = publisherRecordRights(
      permissions,
      { id: record.id, groupId: record.group?.id ?? null },
      {
        memberId: member?.id ?? null,
        responsibleForId: member?.responsibleFor?.id ?? null,
        deputyForId: member?.deputyFor?.id ?? null,
      },
    )
    const leader = { responsibleForId: member?.responsibleFor?.id ?? null, deputyForId: member?.deputyFor?.id ?? null }
    const reports = reportAccess({ permissions, leader, publisherGroupId: record.group?.id ?? null })
    const blocks = await loadRecordBlocks(db, rights, {
      publisherId,
      congregationId,
      pioneerYear,
      serviceYear,
      timeZone,
      withReports: rights.canViewActivity && record.isPublisher,
      now,
      clock,
      viewer: await eventViewerOf(context, db),
    })
    return {
      record,
      rights,
      timeZone,
      now: clock,
      today,
      earliestDeparture: earliestDeparture(today),
      serviceYear,
      pioneerYear,
      ...blocks,
      reportRights: { canRecord: reports.canRecord, canCorrect: reports.canCorrect },
      age: record.birthDate ? ageOn(record.birthDate, today) : null,
      anonymisedOn: record.leftAt ? anonymisationDate(record.leftAt, DEFAULT_RETENTION_MONTHS) : null,
    }
  })
}

export default function PublisherPage({ loaderData }: Route.ComponentProps) {
  const { record, rights, timeZone, enrolmentOptions, assignments } = loaderData
  const name = formatPersonName(record)
  const editor = useRecordEditor(record.id, { name, enrolments: loaderData.enrolments, options: enrolmentOptions })
  const [visit, setVisit] = useState<VisitTarget | null>(null)
  const openVisit = () => setVisit({ publisherId: record.id, name, lastVisit: record.lastPastoralVisitAt })
  const showActivity = loaderData.activity == null && loaderData.reportMonths.length > 0
  const stacked = editor.docked && editor.panel != null
  useOpenParam('panel', value => value === 'visit' && rights.canRecordVisit && openVisit())

  return (
    // The marker lets the app shell stop clipping as a scroll container, so the docked panel can stick.
    <div data-sticky-content="" className="flex flex-col gap-5">
      <PageTopbar
        trail={[{ label: m.sidebar_publishers(), to: '/publishers' }, { label: name }]}
        actions={
          <RecordActions
            record={record}
            rights={rights}
            s21={{ years: loaderData.s21Years, defaultYear: loaderData.serviceYear }}
            today={loaderData.today}
            earliestDeparture={loaderData.earliestDeparture}
            retentionMonths={DEFAULT_RETENTION_MONTHS}
          />
        }
        help={<HelpEntryButton slug="publisher-arrivals-departures" />}
      >
        <RecordHeader
          record={record}
          pioneerLabel={loaderData.activity ? pioneerProfileLabel(loaderData.activity) : null}
          help={<HelpEntryButton slug="publisher-arrivals-departures" />}
        />
      </PageTopbar>
      <RecordQuickContacts record={record} />
      <RecordStatusNote record={record} timeZone={timeZone} anonymisedOn={loaderData.anonymisedOn} />

      <RecordColumns
        stacked={stacked}
        factsFirst={editor.emergencyOpen}
        panel={editor.docked && editor.panel}
        main={
          <>
            {showActivity && (
              <RecordActivity
                serviceYear={loaderData.serviceYear}
                months={loaderData.reportMonths}
                canRecord={loaderData.reportRights.canRecord}
                canCorrect={loaderData.reportRights.canCorrect}
                selectedMonth={editor.selectedMonth}
                onOpen={editor.openReport}
              />
            )}
            {rights.canSeeEnrolments && (
              <RecordPioneerService
                publisherId={record.id}
                name={name}
                activity={loaderData.activity}
                serviceYear={loaderData.pioneerYear}
                enrolments={loaderData.enrolments}
                options={enrolmentOptions ?? EMPTY_OPTIONS}
                canManage={rights.canManageEnrolments && enrolmentOptions != null}
                canEnrol={rights.canManageEnrolments && enrolmentOptions != null && personKindOf(record) === 'baptized'}
                editing={editor.enrolmentOpen}
                onEdit={editor.openEnrolment}
              />
            )}
            {assignments && (
              <RecordProgramme assignments={assignments} absences={loaderData.absences} timeZone={timeZone} />
            )}
            {rights.canViewAttributions && (
              <RecordTerritories
                territories={loaderData.territories}
                canOpen={rights.canOpenTerritories}
                timeZone={timeZone}
                now={loaderData.now}
              />
            )}
          </>
        }
        facts={
          <RecordFacts
            record={record}
            age={loaderData.age}
            emergency={loaderData.emergency}
            rights={rights}
            emergencyOpen={editor.emergencyOpen}
            onOpenEmergency={editor.openEmergency}
            onOpenVisit={openVisit}
          />
        }
      />
      {!editor.docked && editor.panel}
      {editor.discard}
      <VisitDialog target={visit} today={loaderData.today} onClose={() => setVisit(null)} />
    </div>
  )
}

const EMPTY_OPTIONS = {
  months: [],
  years: [],
  rates: { 'monthly-aux': 0, 'permanent-aux': 0, permanent: 0, special: 0, missionary: 0 },
  auxiliaryRates: { byServiceYear: {}, standard: 0 },
  hidePermanentAuxiliary: true,
}

// Opening, closing or swapping the « ? » article changes only `?help=`: the page keeps its data.
export { skipRevalidationForHelpPanel as shouldRevalidate } from '~/features/help'
