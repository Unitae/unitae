import { markInactiveSince } from '~/features/publishers/index.server'
import * as m from '~/i18n/paraglide/messages'
import { congregationContext } from '~/shared/auth/route-context.server'
import { zonedNow } from '~/shared/utils/zoned-now'

import { runLifecycleAction } from './_lifecycle-action.server'
import type { Route } from './+types/mark-as-inactive'

function monthField(form: FormData, name: string): number | null {
  const value = form.get(name)
  return typeof value === 'string' && value.trim() !== '' ? Number(value) : null
}

// Inactivity starts from the month the record's dialog sends, and the same dialog corrects the month of someone
// already inactive. Without a month, marking takes the congregation's current one; a correction, or a month without
// its year, is refused. The aggregate refuses, and says why: someone who left or is not a publisher, a month still to
// come, one not after their baptism or before their birth, and one at or before a report where they preached.
export async function action({ request, params, context }: Route.ActionArgs) {
  const now = zonedNow(context.get(congregationContext).timezone)
  const current = { year: now.getFullYear(), month: now.getMonth() }
  const form = await request.formData()
  const month = monthField(form, 'month')
  const year = monthField(form, 'year')
  const correction = form.get('correction') === '1'
  const sentNone = month == null && year == null
  const since = month != null && year != null ? { year, month } : current

  return runLifecycleAction({
    request,
    params,
    context,
    refusal: (sentNone && !correction) || (month != null && year != null) ? null : m.publishers_form_error_date(),
    refusesByThrowing: true,
    action: (db, memberId, congregationId, actorId) =>
      markInactiveSince(db, memberId, congregationId, actorId, since, current),
    successMessage: name =>
      correction
        ? m.publishers_record_inactive_month_success({ name })
        : m.publishers_view_mark_as_inactive_success({ name }),
    errorMessage: name => m.publishers_view_mark_as_inactive_error({ name }),
  })
}
