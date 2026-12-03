import { redirect } from 'react-router'
import { kindDeletion } from '~/features/events/index.server'
import { congregationContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'
import type { Route } from './+types/deletion'

/** What « Supprimer… » says of a type (plan 7d-3b-2), read when its dialog opens: the types' managers', who delete them. */
export function loader({ params, context }: Route.LoaderArgs) {
  if (!context.get(permissionsContext).has(Permission.CanManageProgramTemplates)) throw redirect('/settings')
  const { timezone: timeZone } = context.get(congregationContext)
  const kindId = requireParamId(params.templateId)
  return withScopeFromContext(context, async (db, congregationId) => {
    const deletion = await kindDeletion(db, kindId, { congregationId, timeZone, now: new Date() })
    if (deletion == null) throw redirect('/settings/templates')
    return { deletion }
  })
}

// Read when the dialog opens, and then only: read again after the deletion, a type that is gone would send the page to the
// list once more, and the message would be lost on the way.
export const shouldRevalidate = () => false
