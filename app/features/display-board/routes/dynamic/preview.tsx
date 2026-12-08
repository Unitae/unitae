import { previewForForm } from '~/features/display-board/server/dynamic-preview.server'
import {
  currentAccountContext,
  permissionsContext,
  requirePermission,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'
import type { Route } from './+types/preview'

// The live preview of a dynamic document's form: today's data for the choices the form holds, unsaved. It reads only
// and answers with the key of the content it was asked for, so the form shows an answer only for what it still holds.
const DIGITS = /^\d+$/

/** The document the form edits, when it edits one: a number the form posts, anything else means a new document. */
function documentIdOf(raw: FormDataEntryValue | null): number | null {
  return typeof raw === 'string' && DIGITS.test(raw) ? Number(raw) : null
}

function textOf(raw: FormDataEntryValue | null): string | undefined {
  return typeof raw === 'string' ? raw : undefined
}

export async function action({ request, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  requirePermission(permissions, Permission.CanManageDynamicBoardDocuments)
  const form = await request.formData()
  const ref = textOf(form.get('dynamicRef'))

  return withScopeFromContext(context, async db => {
    const { congregationId } = context.get(currentAccountContext)
    const result = await previewForForm(db, congregationId, {
      documentId: documentIdOf(form.get('previewDocumentId')),
      type: textOf(form.get('dynamicType')) ?? '',
      ref: ref ? ref : null,
      dynamicConfig: textOf(form.get('dynamicConfig')),
    })
    const key = textOf(form.get('previewKey')) ?? ''
    return { key, data: result.ok ? result.data : null, reason: result.ok ? null : result.reason }
  })
}
