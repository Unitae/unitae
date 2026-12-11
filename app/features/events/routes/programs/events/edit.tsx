import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { WorkbookProposalChangedError } from '~/features/events/server/apply-workbook-proposal.server'
import { resolveEventItem } from '~/features/events/server/events-auth.server'
import type { ItemKind } from '~/features/events/server/item-projection.server'
import { notifyFreedRooms } from '~/features/events/server/notify-assignment.server'
import { eventKindCounts, findProgrammeEvent } from '~/features/events/server/programme-event.queries'
import { canChangeEvent } from '~/features/events/server/schedule-rights.server'
import { EventEditor } from '~/features/events/ui/EventEditor'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'
import { loadEditor } from './_edit-event-editor.server'
import { handleEditIntent, type IntentResult, kindsFilledBy } from './_edit-event-intents.server'
import { writesItems } from './_edit-event-rights.server'

import type { Route } from './+types/edit'

const logger = createLogger('event-editor')

export const meta: Route.MetaFunction = () => {
  return [{ title: m.programs_edit_meta_title() }]
}

/** « Modifier la réunion »: the event's own fields, for whoever may change the event (loadEditor). */
export function loader(args: Route.LoaderArgs) {
  return loadEditor(args, null)
}
/**
 * The workbook bar reads its outcome from the action data: its refusal stays on the bar (`error`), not in a toast too;
 * its success is a toast and the bar closes on `message`.
 */
async function workbookApplyResponse(
  session: Awaited<ReturnType<typeof getSession>>,
  result: Extract<IntentResult, { message: string | null }> | null,
) {
  if (result?.message) session.flash('success', result.message)
  const headers = { 'Set-Cookie': await commitSession(session) }
  if (result?.failure) return data({ error: result.failure }, { headers })
  return data({ ok: true, message: result?.message ?? null }, { headers })
}

export async function action(args: Route.ActionArgs) {
  try {
    return await editIntent(args)
  } catch (error) {
    // Caught here, outside the transaction, never inside it: a caught error inside would let the request commit what
    // it wrote. The programme changed under the workbook apply, so its writes were rolled back: the bar says so.
    if (error instanceof WorkbookProposalChangedError) {
      const session = await getSession(args.request.headers.get('Cookie'))
      return workbookApplyResponse(session, { message: null, failure: m.programs_edit_workbook_stale() })
    }
    throw error
  }
}

async function editIntent(args: Route.ActionArgs) {
  const { request, params, context } = args
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const session = await getSession(request.headers.get('Cookie'))
  const eventId = requireParamId(params.eventId, '/programs')
  const formData = await request.formData()
  const intent = formData.get('intent')

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const can = (role: Permission) => permissions.has(role)
    const event = await findProgrammeEvent(db, eventId, congregationId)
    if (!event) throw redirect('/programs')

    const checks = {
      itemInEvent: (kind: ItemKind, itemId: string | undefined) =>
        resolveEventItem(db, itemId ?? null, kind, eventId, congregationId),
    }
    const asked = { userId: currentUser.id, congregationId }
    // An intent writing no item changes the event itself: its kind's responsible's. One writing items asks for
    // filling and changing their schedule, never the event's right.
    const allowed =
      kindsFilledBy(intent).length === 0
        ? await canChangeEvent(db, can, currentUser.id, event, congregationId)
        : await writesItems(db, can, asked, event, { intent, formData }, checks)
    if (!allowed) {
      logger.warn('editor refused an intent', { eventId, intent: String(intent), ...asked })
      throw redirect('/programs')
    }

    const { timezone, locale } = context.get(congregationContext)
    const result = await handleEditIntent(
      intent,
      formData,
      db,
      eventId,
      congregationId,
      currentUser.id,
      timezone,
      checks,
      { allDay: event.allDay, counted: await eventKindCounts(db, event.templateId, congregationId) },
    )
    if (result && 'reply' in result) return data(result.reply(), { status: 400 })
    const freed = result?.freed
    if (freed != null && freed.rooms.length > 0) {
      // Best-effort (dispatchAssignmentDiffs): a notice that fails is logged and never undoes the change.
      const notice = { event, congregationId, actorId: currentUser.id, locale, timezone }
      await notifyFreedRooms(db, notice, freed)
    }
    // The workbook bar reads its own outcome from the action data: a refusal stays on the bar, not in a toast too.
    if (intent === 'apply-workbook') return workbookApplyResponse(session, result)
    if (result?.message) session.flash('success', result.message)
    if (result?.failure) session.flash('error', result.failure)

    return data({ ok: true }, { headers: { 'Set-Cookie': await commitSession(session) } })
  })
}

export default function EditEventPage({ loaderData }: Route.ComponentProps) {
  return <EventEditor {...loaderData} />
}
