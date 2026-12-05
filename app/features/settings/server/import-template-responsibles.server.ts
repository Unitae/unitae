import type JsZip from 'jszip'
import { RESPONSIBILITY_SCOPES, ResponsibilityScope } from '~/features/events'
import type { KindResponsibleRoles } from '~/features/events/index.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-event-templates')

/**
 * The archive's responsible of each scope, by restored kind id, as it held them on the kind (plan 9a): every kind the
 * archive restored, one naming none with none.
 */
export type KindResponsibles = Map<number, KindResponsibleRoles>

/**
 * Reads the archive's type-level responsibles, which a type no longer holds (plan 9a): handed on to the settle step,
 * which gives them to the schedule templates of an archive carrying none (2.20 and older), as migrating live data did.
 * Writes nothing.
 */
export async function importTemplateResponsibles(zip: JsZip, idMap: EntityIdMap): Promise<KindResponsibles> {
  const responsibles: KindResponsibles = new Map()
  // Every kind restored, so the settle step tells a kind naming none from one of the congregation's own it left out.
  for (const kind of await readNdjsonFile<{ id: number }>(zip, 'programme-templates')) {
    const restored = idMap.getOptional('programme-templates', kind.id)
    if (restored != null) responsibles.set(restored, { programme: null, service: null })
  }
  const records = await readNdjsonFile<{
    id: number
    templateId: number
    roleId?: number
    userId?: number
    scope?: string
  }>(zip, 'programme-template-responsibles')

  // Pre-2.7 archives name a UserAccount instead of a role. There is no safe mapping back —
  // picking a role that user happens to hold would silently widen the delegation to everyone
  // else in it — so those rows are dropped and counted, the same way v2.5 preset-level
  // eligibility was. The file is still read so its presence never fails the import.
  let skippedLegacy = 0

  for (const record of records) {
    const templateId = idMap.getOptional('programme-templates', record.templateId)
    if (!templateId) continue

    if (record.roleId == null) {
      skippedLegacy += 1
      continue
    }

    const roleId = idMap.getOptional('roles', record.roleId)
    if (!roleId) continue

    // Pre-2.8 archives have no scope: their single row is the whole-event
    // delegation, which is exactly what 'programme' means. An unrecognised value
    // would fail the CHECK constraint mid-import, so it is normalised here.
    const scope = RESPONSIBILITY_SCOPES.find(s => s === record.scope) ?? ResponsibilityScope.Programme
    const roles = responsibles.get(templateId) ?? { programme: null, service: null }
    responsibles.set(templateId, {
      ...roles,
      [scope === ResponsibilityScope.Service ? 'service' : 'programme']: roleId,
    })
  }

  if (skippedLegacy > 0) {
    logger.info(
      `Skipped ${skippedLegacy} pre-2.7 template responsible row(s): they name a user, not a role. Re-assign them in the template settings.`,
    )
  }
  return responsibles
}
