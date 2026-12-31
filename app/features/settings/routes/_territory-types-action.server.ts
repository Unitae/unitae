import { parseWithZod } from '@conform-to/zod/v4'
import { data, type RouterContextProvider } from 'react-router'
import { builtInTypeSchema, ownTypeSchema } from '~/features/settings/schemas/territory-type.schema'
import type { TypeErrors } from '~/features/settings/ui/TerritoryTypeForm'
import { TerritoryKindKey } from '~/features/territories'
import {
  createTerritoryKind,
  KindInCampaignError,
  KindTakenError,
  kindName,
  NoBaseMapError,
  removeTerritoryKind,
  updateBuiltInKind,
  updateOwnKind,
} from '~/features/territories/index.server'
import * as m from '~/i18n/paraglide/messages'
import { currentAccountContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { TERRITORY_SAVE_LOCK_TIMEOUT_MS, TERRITORY_SETTINGS_TX_TIMEOUT_MS } from '~/shared/constants/limits'
import { ConflictError, LockTimeoutError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { okWithToast } from './_toast.server'

const refusal = (errors: TypeErrors, status = 409) => data({ ok: false as const, errors }, { status })

/**
 * Creates, changes or removes a type, as the panel of Settings › Territory types asks; a refusal comes back by field.
 * The route checks the right.
 */
export async function changeTerritoryType(request: Request, context: Readonly<RouterContextProvider>) {
  const { id: actorId } = context.get(currentAccountContext)
  const formData = await request.formData()
  const intent = formData.get('intent')
  const key = String(formData.get('key') ?? '')

  // A save waits a few seconds for another one, then says so; zones taking their entrances back may take a while.
  const write = (
    change: (db: TransactionClient, who: { congregationId: number; actorId: number }) => Promise<unknown>,
  ) =>
    withScopeFromContext(context, (db, congregationId) => change(db, { congregationId, actorId }), {
      timeout: TERRITORY_SETTINGS_TX_TIMEOUT_MS,
      lockTimeoutMs: TERRITORY_SAVE_LOCK_TIMEOUT_MS,
    })

  try {
    if (intent === 'remove') {
      await write((db, who) => removeTerritoryKind(db, who, key))
      return okWithToast(request, m.settings_territory_types_removed())
    }

    const builtIn = Object.values(TerritoryKindKey).find(value => value === key)
    if (intent === 'update' && builtIn != null) {
      const submission = parseWithZod(formData, { schema: builtInTypeSchema })
      if (submission.status !== 'success') return refusal(submission.error ?? {}, 400)
      const { mode, duration, roles, 'phone-active': isActive } = submission.value
      await write((db, who) =>
        updateBuiltInKind(db, who, builtIn, { mode, durationDays: duration, allowedRoleIds: roles, isActive }),
      )
      return okWithToast(request, m.settings_territory_types_saved())
    }

    const submission = parseWithZod(formData, { schema: ownTypeSchema })
    if (submission.status !== 'success') return refusal(submission.error ?? {}, 400)
    const { duration, roles, survey, 'entrance-name': entranceName, ...value } = submission.value
    const input = { ...value, durationDays: duration, allowedRoleIds: roles, isSurveyed: survey, entranceName }
    if (intent === 'create') {
      await write((db, who) => createTerritoryKind(db, who, input))
      return okWithToast(request, m.settings_territory_types_created())
    }
    await write((db, who) => updateOwnKind(db, who, key, input))
    return okWithToast(request, m.settings_territory_types_saved())
  } catch (error) {
    const errors = refusalOf(error)
    if (errors == null) throw error
    return refusal(errors)
  }
}

/** What the panel says of a refusal, by field; null for anything else, which stays an error. */
function refusalOf(error: unknown): TypeErrors | null {
  if (error instanceof KindTakenError) {
    const name = kindName(error.by)
    return error.field === 'name'
      ? { name: [m.settings_territory_types_name_taken({ name })] }
      : {
          letter: [
            m.settings_territory_types_letter_taken({ letter: error.letter, name, suggestion: error.suggestion }),
          ],
        }
  }
  if (error instanceof KindInCampaignError) {
    return { '': [m.settings_territory_types_remove_campaign({ campaign: error.campaign })] }
  }
  if (error instanceof NoBaseMapError) return { '': [m.settings_territories_kind_mode_no_map()] }
  if (error instanceof LockTimeoutError) return { '': [m.territory_save_busy()] }
  if (error instanceof NotFoundError) return { '': [m.settings_territory_types_gone()] }
  // The page keeps these from being sent: only a territory or a survey saved meanwhile brings one.
  if (error instanceof ConflictError || error instanceof ValidationError) {
    return { '': [m.settings_territory_types_changed()] }
  }
  return null
}
