import { redirect } from 'react-router'
import { generateS13ExportExcel } from '~/features/territories/server/s13-export.server'
import { getTerritoriesExportData } from '~/features/territories/server/territories-export-data.server'
import * as m from '~/i18n/paraglide/messages'
import { currentAccountContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import logger from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'

import type { Route } from './+types/excel-export'

export const meta: Route.MetaFunction = () => {
  return [{ title: m.attributions_excel_export_meta_title() }]
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  if (!permissions.has(Permission.CanViewTerritoryAttributions)) {
    logger.warn(
      `Try to generate S-13 XLSX report. User ID: ${currentUser.id}. Does NOT have rights to access territories.`,
    )
    throw redirect('/')
  }

  logger.info(`Generating S-13 XLSX report Year: ${params.year}. User ID: ${currentUser.id}.`, {
    userId: currentUser.id,
  })

  const { congregationId } = currentUser

  // Read in the scope, the workbook written after it closes: the write takes no pool connection.
  const exportData = await withScopeFromContext(context, db =>
    getTerritoriesExportData(db, congregationId, Number(params.year)),
  )
  const file = await generateS13ExportExcel(exportData, params.year)

  return new Response(await file.xlsx.writeBuffer(), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.ms-excel',
      'Content-Disposition': `attachment; filename="S-13_F-${params.year}.xlsx"`,
    },
  })
}
