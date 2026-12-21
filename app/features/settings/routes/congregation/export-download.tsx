import { redirect } from 'react-router'
import { getOwnedDataTransferJob } from '~/features/settings/server/data-transfer.queries'
import * as m from '~/i18n/paraglide/messages'
import { currentAccountContext, permissionsContext, requirePermission } from '~/shared/auth/route-context.server'
import { getFileBuffer } from '~/shared/infra/file-storage.server'
import { Permission } from '~/shared/types/permission'
import { redirectWithToast } from '../_toast.server'
import type { Route } from './+types/export-download'

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  requirePermission(permissions, Permission.CanExportCongregationData)

  const currentUser = context.get(currentAccountContext)
  const job = await getOwnedDataTransferJob(params.jobId, currentUser.congregationId, currentUser.id, 'export')
  if (!job) {
    throw redirect('/settings/data')
  }

  const state = await job.getState()
  if (state !== 'completed' || !job.returnvalue) {
    throw redirect(`/settings/data?export=${params.jobId}`)
  }

  const storageKey = job.returnvalue as string
  const buffer = await getFileBuffer(storageKey)
  // Expired and deleted: back to the page without following the export, which would offer it again.
  if (!buffer) {
    throw await redirectWithToast(request, '/settings/data', m.export_archive_gone(), 'error')
  }

  const date = new Date().toISOString().slice(0, 10)

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="unitae-export-${date}.unitae"`,
      'Content-Length': String(buffer.length),
    },
  })
}
