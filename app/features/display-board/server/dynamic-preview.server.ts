import { type DynamicType, isDynamicType } from '~/features/display-board/model/dynamic-document.type'
import { submittedDynamicConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { getDynamicDocumentData } from '~/features/display-board/server/dynamic-documents.server'
import { withServiceSchedules } from '~/features/display-board/server/programme-schedules.server'
import { NO_ACCOUNT } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// The data a dynamic document shows today, read the way its viewer and its form's live preview read it: the events as
// they print, for everyone. One place, so the preview of an unsaved form and the saved document cannot disagree.

/** Which document a preview reads: its type and reference, and whether its services are shown when nothing else says. */
export interface PreviewTarget {
  type: DynamicType
  ref: string | null
  showServices: boolean
}

/** Today's data of a dynamic document under the given configuration, as it prints. */
export async function previewDocumentData(
  db: TransactionClient,
  congregationId: number,
  target: PreviewTarget,
  dynamicConfig: unknown,
) {
  const data = await getDynamicDocumentData(db, target.type, target.ref, congregationId, NO_ACCOUNT, {
    showServices: target.showServices,
    dynamicConfig,
  })
  return withServiceSchedules(db, data, congregationId)
}

/** Why a preview could not be read: the document is not this congregation's, or its form has not chosen what it shows. */
export type PreviewRefusal = 'unknown-document' | 'nothing-chosen' | 'unreadable'

export type PreviewInput = {
  /** The saved document the form edits; null for a document not added yet, whose type and reference the form carries. */
  documentId: number | null
  type: string
  ref: string | null
  /** The configuration as the form posts it: the same value the save takes. */
  dynamicConfig: string | undefined
}

/**
 * What the form's preview shows for the choices it holds now, unsaved: the data read from its configuration as the save
 * would read it, or the reason it cannot be read yet (a type not chosen, a choice the save would refuse).
 */
export async function previewForForm(
  db: TransactionClient,
  congregationId: number,
  input: PreviewInput,
): Promise<
  { ok: true; data: Awaited<ReturnType<typeof previewDocumentData>> } | { ok: false; reason: PreviewRefusal }
> {
  const target = await previewTargetOf(db, congregationId, input)
  if (target == null) return { ok: false, reason: 'unknown-document' }
  const config = submittedDynamicConfig(target.type, input.dynamicConfig)
  if (!config.ok) return { ok: false, reason: config.reason === 'nothing-chosen' ? 'nothing-chosen' : 'unreadable' }
  return { ok: true, data: await previewDocumentData(db, congregationId, target, config.config) }
}

async function previewTargetOf(
  db: TransactionClient,
  congregationId: number,
  input: PreviewInput,
): Promise<PreviewTarget | null> {
  if (input.documentId != null) {
    const saved = await db.boardDynamicDocumentSettings.findFirst({
      where: { id: input.documentId, congregationId },
      select: { dynamicType: true, dynamicRef: true, showServices: true },
    })
    return saved && isDynamicType(saved.dynamicType)
      ? { type: saved.dynamicType, ref: saved.dynamicRef, showServices: saved.showServices }
      : null
  }
  return isDynamicType(input.type) ? { type: input.type, ref: input.ref, showServices: false } : null
}
