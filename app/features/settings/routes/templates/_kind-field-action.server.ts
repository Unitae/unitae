import { data } from 'react-router'
import { FIELD_VALUE_MAX, isKindFieldType } from '~/features/events'
import {
  createKindField,
  deleteKindField,
  type KindFieldRefusal,
  orderKindFields,
  updateKindField,
} from '~/features/events/index.server'
import type { TemplateActionResult } from '~/features/settings/server/template-item-action.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'

// The type panel's « Informations » (spec D15, D59, D60): add, change, remove and order a kind's questions. The route
// checked the right to edit the kind first (canEditKindSettings, D70); a built-in kind is refused before this.

const ID = /^[1-9][0-9]*$/
const LINES = /\r?\n/

const REFUSALS: Record<KindFieldRefusal, () => string> = {
  name: () => m.settings_template_fields_refused_name(),
  type: () => m.common_generic_error(),
  options: () => m.settings_template_fields_refused_options(),
  option: () => m.settings_template_fields_refused_option_long({ max: FIELD_VALUE_MAX.choice }),
  system: () => m.settings_template_system_locked_intent(),
  stale: () => m.settings_template_schedules_stale(),
}

const refused = (message: string, status = 400): TemplateActionResult => ({
  kind: 'refused',
  response: data({ status: 'error', error: { '': [message] } }, { status }),
})

const idOf = (value: FormDataEntryValue | null) => (typeof value === 'string' && ID.test(value) ? Number(value) : null)
const optionsOf = (formData: FormData) => {
  const raw = formData.get('options')
  return typeof raw === 'string' ? raw.split(LINES) : undefined
}

function answered(outcome: { ok: true } | { ok: false; reason: KindFieldRefusal } | null): TemplateActionResult | null {
  if (outcome == null) return null
  if (!outcome.ok) return refused(REFUSALS[outcome.reason](), outcome.reason === 'stale' ? 409 : 400)
  return { kind: 'saved', message: m.settings_template_fields_saved() }
}

/** The « Informations » intents; undefined for any other. */
export async function handleKindFieldIntent(
  db: TransactionClient,
  kindId: number,
  formData: FormData,
  actor: { id: number; congregationId: number },
): Promise<TemplateActionResult | null | undefined> {
  const intent = formData.get('intent')
  const { id: actorId, congregationId } = actor
  const name = String(formData.get('name') ?? '')
  const showOnDocuments = formData.get('showOnDocuments') === 'on'
  if (intent === 'add-field') {
    const type = formData.get('type')
    if (!isKindFieldType(type)) return refused(m.common_generic_error())
    const input = { name, type, options: optionsOf(formData) ?? [], showOnDocuments }
    return answered(await createKindField(db, kindId, input, congregationId, actorId))
  }
  if (intent === 'update-field') {
    const fieldId = idOf(formData.get('fieldId'))
    if (fieldId == null) return refused(m.common_generic_error())
    const change = { name, options: optionsOf(formData), showOnDocuments }
    return answered(await updateKindField(db, kindId, fieldId, change, congregationId, actorId))
  }
  if (intent === 'delete-field') {
    const fieldId = idOf(formData.get('fieldId'))
    if (fieldId == null) return refused(m.common_generic_error())
    return answered(await deleteKindField(db, kindId, fieldId, congregationId, actorId))
  }
  if (intent === 'order-fields') {
    const ids = formData.getAll('fieldId').map(idOf)
    if (ids.length === 0 || ids.some(id => id == null)) return refused(m.common_generic_error())
    return answered(await orderKindFields(db, kindId, ids as number[], congregationId, actorId))
  }
  return undefined
}
