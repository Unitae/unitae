import { parseWorkbookDecisions } from '~/features/events/schemas/workbook-apply.schema'
import { applyWorkbookProposal } from '~/features/events/server/apply-workbook-proposal.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { IntentResult } from './_edit-event-intents.server'

// The « Valider les changements » intent of « Modifier le planning »: the workbook proposal applied with the person's
// decisions. The service recomputes the proposal and refuses a stale one; this maps its outcome to what the page says.

export async function handleApplyWorkbook(
  formData: FormData,
  db: TransactionClient,
  eventId: number,
  congregationId: number,
  actorId: number,
  timezone: string,
): Promise<IntentResult> {
  const parsed = parseWorkbookDecisions(formData.get('decisions'))
  if (!parsed.ok) return { message: null, failure: m.programs_edit_workbook_invalid() }

  const outcome = await applyWorkbookProposal(db, {
    eventId,
    congregationId,
    actorId,
    timezone,
    decisions: parsed.value,
  })
  switch (outcome.outcome) {
    case 'applied':
      return { message: m.programs_edit_workbook_applied() }
    case 'stale':
      return { message: null, failure: m.programs_edit_workbook_stale() }
    case 'hidden':
    case 'invalid':
      return { message: null, failure: m.programs_edit_workbook_invalid() }
  }
}
