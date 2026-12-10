import { data } from 'react-router'
import { workbookSchema } from '~/features/events/schemas/workbook.schema'
import { saveWorkbook } from '~/features/events/server/save-workbook.server'
import { canEditProgrammeSchedules } from '~/features/events/server/schedule-rights.server'
import { currentAccountContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { Route } from './+types/workbook'

const logger = createLogger('programs-workbook')

// POST /programs/workbook: keeps the midweek workbook the browser read from its PDF, for its weeks. A resource route:
// no page, the JSON body in, the outcome out. Whoever may edit a midweek programme schedule may post it.

function refused(error: string, status: number) {
  return data({ ok: false as const, error }, { status })
}

export async function action({ request, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return refused('body must be JSON', 400)
  }
  const parsed = workbookSchema.safeParse(payload)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    logger.warn('refused a kept workbook', { field: first?.path.join('.') ?? '', reason: first?.message ?? '' })
    return refused(first?.message ?? 'invalid workbook', 400)
  }

  return withScopeFromContext(context, async db => {
    const may = await canEditProgrammeSchedules(
      db,
      role => permissions.has(role),
      currentUser.id,
      currentUser.congregationId,
    )
    if (!may) return refused('forbidden', 403)
    const saved = await saveWorkbook(db, parsed.data, currentUser.congregationId, currentUser.id)
    return { ok: true as const, issue: saved.issue, weeks: saved.weeks }
  })
}
