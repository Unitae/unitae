import { markInactiveSince } from '~/features/publishers/index.server'
import * as m from '~/i18n/paraglide/messages'
import { congregationContext } from '~/shared/auth/route-context.server'
import { zonedNow } from '~/shared/utils/zoned-now'

import { runLifecycleAction } from './_lifecycle-action.server'
import type { Route } from './+types/mark-as-inactive'

function monthField(form: FormData, name: string): number | null {
  const value = form.get(name)
  return typeof value === 'string' && value !== '' ? Number(value) : null
}

// Inactivity starts from the month the record's dialog sends, the congregation's current month by default, and the
// same dialog corrects the month of someone already inactive. The aggregate refuses a month still to come, one
// before the person's birth or at or before a report where they preached, and says why.
export async function action({ request, params, context }: Route.ActionArgs) {
  const now = zonedNow(context.get(congregationContext).timezone)
  const current = { year: now.getFullYear(), month: now.getMonth() }
  const form = await request.formData()
  const month = monthField(form, 'month')
  const year = monthField(form, 'year')
  const since = month == null || year == null ? current : { year, month }
  const correction = form.get('correction') === '1'

  return runLifecycleAction({
    request,
    params,
    context,
    action: (db, memberId, congregationId, actorId) =>
      markInactiveSince(db, memberId, congregationId, actorId, since, current),
    successMessage: name =>
      correction
        ? m.publishers_record_inactive_month_success({ name })
        : m.publishers_view_mark_as_inactive_success({ name }),
    errorMessage: name => m.publishers_view_mark_as_inactive_error({ name }),
  })
}
