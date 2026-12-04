import { audienceRefusalMessage } from '~/features/events/server/event-audience.server'
import { type RevertTarget, revertToRepetition } from '~/features/events/server/event-own-values.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'

const FIELD = /^field-([1-9][0-9]*)$/

/** The value a « revenir à … » names: `name`, `when`, `audience` or `field-<id>`; null for anything else. */
export function revertTargetOf(raw: FormDataEntryValue | null): RevertTarget | null {
  if (raw === 'name' || raw === 'when' || raw === 'audience') return raw
  const field = typeof raw === 'string' ? FIELD.exec(raw) : null
  return field == null ? null : { fieldId: Number(field[1]) }
}

/**
 * « revenir à … » on « Modifier la réunion » (spec D55, §5.6): one value of an event its repetition holds goes back to
 * the repetition's, saved at once as the event form's duties are. The route asked for the event's right (D54).
 */
export async function handleRevertOwn(
  formData: FormData,
  db: TransactionClient,
  eventId: number,
  ctx: { congregationId: number; actorId: number; timeZone: string },
): Promise<{ message: string | null; failure?: string }> {
  const target = revertTargetOf(formData.get('target'))
  if (target == null) return { message: null }
  const done = await revertToRepetition(db, eventId, target, ctx)
  // Its kind counted for the averages meanwhile: said, never silently left as it was (D80).
  if (typeof done === 'object') return { message: null, failure: audienceRefusalMessage(done.refused) }
  return done ? { message: m.repetitions_own_reverted() } : { message: null }
}
