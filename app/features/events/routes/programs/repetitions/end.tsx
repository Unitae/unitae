import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { repetitionEndSchema } from '~/features/events/schemas/repetition-end.schema'
import { endRepetition } from '~/features/events/server/end-repetition.server'
import { repetitionEnd } from '~/features/events/server/repetition-end.queries'
import { canChangeEventsOfKind } from '~/features/events/server/schedule-rights.server'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import type { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'
import type { Route } from './+types/end'

const BACK = '/programs/repetitions'

/** For « Gérer » or its kind's responsible (D54, D56), as changing it; anyone else goes back to the list. */
function endOfRepetition(context: Route.LoaderArgs['context'], ruleId: number, now: Date) {
  const permissions = context.get(permissionsContext)
  const can = (permission: Permission) => permissions.has(permission)
  const userId = context.get(currentAccountContext).id
  const timeZone = context.get(congregationContext).timezone
  return withScopeFromContext(context, async (db, congregationId) => {
    const end = await repetitionEnd(db, ruleId, { congregationId, timeZone, now })
    if (end == null || !(await canChangeEventsOfKind(db, can, userId, end.kindId, congregationId))) {
      throw redirect(BACK)
    }
    return { end, userId, timeZone }
  })
}

/** What « Arrêter… » shows (plan 7d-3b-1), read when its dialog opens. */
export async function loader({ params, context }: Route.LoaderArgs) {
  const now = new Date()
  const { end, timeZone } = await endOfRepetition(context, requireParamId(params.ruleId), now)
  return { end, now, timeZone }
}

/** Stops the repetition on its last day, or moves its end (spec D32, D67, D78). */
export async function action({ request, params, context }: Route.ActionArgs) {
  const ruleId = requireParamId(params.ruleId)
  const now = new Date()
  const { userId, timeZone } = await endOfRepetition(context, ruleId, now)
  const parsed = repetitionEndSchema.safeParse(Object.fromEntries(await request.formData()))
  if (!parsed.success) return refused(m.programs_new_error_day(), 400)
  const { lastDay } = parsed.data
  const result = await withScopeFromContext(
    context,
    (db, congregationId) => endRepetition(db, ruleId, lastDay, { congregationId, actorId: userId, timeZone, now }),
    // Two months of events and their people in one go, as changing it.
    { timeout: 30_000 },
  )
  if (result == null) throw redirect(BACK)
  if ('refused' in result) {
    return result.refused === 'past'
      ? refused(m.repetitions_end_error_past(), 400)
      : refused(m.repetitions_end_error_ended(), 409)
  }
  const session = await getSession(request.headers.get('Cookie'))
  session.flash('success', savedMessage(result))
  return data({ ok: true as const }, { headers: { 'Set-Cookie': await commitSession(session) } })
}

const refused = (error: string, status: number) => data({ ok: false as const, error }, { status })

/** « Récurrence arrêtée. 6 évènements supprimés. » */
function savedMessage({ done, deleted }: { done: 'ended' | 'removed' | 'lengthened' | 'same'; deleted: number }) {
  const what = {
    ended: m.repetitions_end_flash_ended,
    removed: m.repetitions_end_flash_removed,
    lengthened: m.repetitions_end_flash_lengthened,
    same: m.repetitions_end_flash_lengthened,
  }[done]()
  return deleted === 0 ? what : `${what} ${m.repetitions_end_flash_deleted({ count: deleted })}`
}

// Read when the dialog opens, and then only: read again after a save, a repetition that is gone would send the page back
// to the list with its search and filters dropped, and the message with them.
export const shouldRevalidate = () => false
