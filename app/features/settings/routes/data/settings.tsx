import { redirect } from 'react-router'
import { HelpEntryButton } from '~/features/help'
import { type DataFollowView, withLiveProgress } from '~/features/settings/model/data-follow'
import { dataRightsOf, readFollowedDataState } from '~/features/settings/server/data-page-state.server'
import { dataTransferQueue } from '~/features/settings/server/data-transfer-queue.server'
import { DataExportSection } from '~/features/settings/ui/DataExportSection'
import { DataImportSection } from '~/features/settings/ui/DataImportSection'
import { SettingsHeader } from '~/features/settings/ui/SettingsHeader'
import { useDataFollow } from '~/features/settings/ui/use-data-follow'
import * as m from '~/i18n/paraglide/messages'
import { congregationContext, currentAccountContext, permissionsContext } from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'
import { handleDataAction } from './_data-action.server'
import type { Route } from './+types/settings'

export const meta: Route.MetaFunction = () => [{ title: m.settings_data_meta_title() }]

export { skipRevalidationForHelpPanel as shouldRevalidate } from '~/features/help'

export async function loader({ request, context }: Route.LoaderArgs) {
  const { canExport, canImport } = dataRightsOf(context.get(permissionsContext))
  if (!canExport && !canImport) throw redirect('/settings')
  const currentUser = context.get(currentAccountContext)
  const { congregationId } = currentUser

  let history: { id: string; finishedOn: number | null }[] = []
  if (canExport) {
    const jobs = await dataTransferQueue.getJobs(['completed'])
    history = jobs
      .filter(job => job.data.type === 'export' && job.data.congregationId === congregationId)
      .sort((a, b) => (b.finishedOn ?? 0) - (a.finishedOn ?? 0))
      .map(job => ({ id: String(job.id), finishedOn: job.finishedOn ?? null }))
  }

  // The jobs the page follows are read by the same code as its progress route. Nothing is read from an archive here,
  // so a page load never inflates it.
  const followed = await readFollowedDataState(
    new URL(request.url).searchParams,
    { congregationId, userId: currentUser.id },
    { canExport, canImport },
  )
  const check = followed.check
  return {
    canExport,
    canImport,
    history,
    timeZone: context.get(congregationContext).timezone,
    exportJob: followed.exportJob,
    importJob: followed.importJob,
    checkState: check?.state ?? null,
    pending:
      check?.state === 'ready' && followed.archive
        ? { archive: followed.archive, check: check.checkId, summary: check.summary }
        : null,
    checking: check?.state === 'checking',
    invalid: check?.state === 'refused',
    unavailable: check?.state === 'failed',
    notStarted: check?.state === 'not-started',
    expired: check?.state === 'expired',
  }
}

export function action({ request, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  // Each intent checks its own right; a caller holding neither is turned away before the form is read.
  if (!permissions.has(Permission.CanExportCongregationData) && !permissions.has(Permission.CanImportCongregationData))
    throw redirect('/settings')
  const currentUser = context.get(currentAccountContext)
  return handleDataAction(request, {
    id: currentUser.id,
    congregationId: currentUser.congregationId,
    ...dataRightsOf(permissions),
  })
}

export default function DataPage({ loaderData }: Route.ComponentProps) {
  const {
    canExport,
    canImport,
    history,
    timeZone,
    exportJob,
    importJob,
    checkState,
    pending,
    checking,
    invalid,
    unavailable,
    notStarted,
    expired,
  } = loaderData
  const view: DataFollowView = { exportJob, importJob, check: checkState ? { state: checkState } : null }
  const live = useDataFollow(view)
  return (
    <div className="flex max-w-4xl flex-col">
      <SettingsHeader
        title={m.settings_entry_data()}
        help={<HelpEntryButton slug="congregation-data" />}
        subtitle={m.settings_data_subtitle()}
      />
      <div className="flex flex-col">
        {canExport && (
          <DataExportSection job={withLiveProgress(exportJob, live?.exportJob)} history={history} timeZone={timeZone} />
        )}
        {canImport && (
          <DataImportSection
            job={withLiveProgress(importJob, live?.importJob)}
            pending={pending}
            checking={checking}
            invalid={invalid}
            unavailable={unavailable}
            notStarted={notStarted}
            expired={expired}
          />
        )}
      </div>
    </div>
  )
}

export { RouteErrorBoundary as ErrorBoundary } from '~/shared/ui/RouteErrorBoundary'
