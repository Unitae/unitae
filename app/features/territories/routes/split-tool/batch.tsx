import { parseWithZod } from '@conform-to/zod/v4'
import { Callout } from '@unitae/ui'
import { useCallback, useState } from 'react'
import { data, Link, useSearchParams } from 'react-router'
import { HelpEntryButton } from '~/features/help'
import { getPhoneTerritoryActive } from '~/features/settings/index.server'
import { kindsMadeInBulk } from '~/features/territories/model/batch-kinds'
import { parseFilters } from '~/features/territories/routes/api/entrances-in-bbox-params'
import { createTerritorySchema } from '~/features/territories/schemas/territory.schema'
import { getBaseMap } from '~/features/territories/server/base-map.server'
import { countAvailableEntrances, getZips } from '~/features/territories/server/buildings.server'
import { computeNextTerritoryNumber } from '~/features/territories/server/compute-next-territory-number.server'
import { createTerritory } from '~/features/territories/server/create-territory.server'
import { listFreeEntrancesWithoutPosition } from '~/features/territories/server/free-entrances.queries'
import { getEditorCenter } from '~/features/territories/server/territory-editor.queries'
import { editorRefusal } from '~/features/territories/server/territory-editor-refusal.server'
import { listTerritoryKinds } from '~/features/territories/server/territory-kinds.queries'
import type { CreatedTerritory } from '~/features/territories/ui/editor/batch-parts'
import { type BatchActionData, TerritoryBatchCreator } from '~/features/territories/ui/editor/TerritoryBatchCreator'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  layoutGate,
  permissionsContext,
  requirePermission,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { TERRITORY_SAVE_LOCK_TIMEOUT_MS } from '~/shared/constants/limits'
import { LimitService } from '~/shared/domain/limits.server'
import { AppError, NotFoundError } from '~/shared/errors/app-error.server'
import { Permission } from '~/shared/types/permission'
import { Button } from '~/shared/ui/button'
import { PageTopbar } from '~/shared/ui/PageTopbar'
import { appErrorToClientMessage } from '~/shared/utils/handle-app-error.server'

import type { Route } from './+types/batch'

export { skipRevalidationForHelpPanel as shouldRevalidate } from '~/features/help'

export const meta: Route.MetaFunction = () => [{ title: m.split_tool_meta_title() }]

// As a middleware, the gate covers the action too, not only the page.
export const middleware: Route.MiddlewareFunction[] = [
  layoutGate(permissions => permissions.has(Permission.CanPlanTerritorySplits)),
]

export function loader({ request, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  requirePermission(permissions, Permission.CanViewTerritories)

  return withScopeFromContext(context, async (db, congregationId) => {
    const params = new URL(request.url).searchParams
    const phoneTypeActive = await getPhoneTerritoryActive(db, congregationId)
    const kinds = kindsMadeInBulk(await listTerritoryKinds(db, congregationId), phoneTypeActive)
    const kind = (kinds.find(candidate => candidate.key === params.get('type')) ?? kinds[0])?.key ?? null
    if (kind == null) return { kind: null, canDraw: permissions.has(Permission.CanManageTerritories) }
    const filters = parseFilters(params)
    const ctx = { phoneTypeActive }

    const counts = []
    for (const option of kinds) {
      const { total } = await countAvailableEntrances(db, congregationId, option.key, ctx, filters)
      counts.push({ kind: { key: option.key, name: option.name }, free: total })
    }
    const map = await getBaseMap(db, congregationId)
    return {
      kind,
      kinds: counts,
      free: counts.find(count => count.kind.key === kind)?.free ?? 0,
      withoutPosition: await listFreeEntrancesWithoutPosition(db, congregationId, kind, ctx, filters),
      suggestedNumber: await computeNextTerritoryNumber(db, congregationId, kind),
      zips: (await getZips(db, congregationId)).map(row => row.zip).sort(),
      center: map == null ? null : await getEditorCenter(db, congregationId),
      map,
    }
  })
}

/** Creates one territory and stays: the answer is data, the page restarts its selection. */
export async function action({ request, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  requirePermission(permissions, Permission.CanPlanTerritorySplits)

  const submission = parseWithZod(await request.formData(), { schema: createTerritorySchema })
  if (submission.status !== 'success') {
    return data<BatchActionData>({ numberError: submission.error?.number?.[0] }, { status: 400 })
  }
  const { number, type, entrances } = submission.value
  const congregation = context.get(congregationContext)
  const { id: actorId } = context.get(currentAccountContext)
  const nextNumber = () => withScopeFromContext(context, db => computeNextTerritoryNumber(db, congregation.id, type))

  try {
    // Only free entrances: the editor's rule refuses one another territory of the type took meanwhile.
    const territory = await withScopeFromContext(
      context,
      async db => {
        await new LimitService(db, congregation).errorIfWouldGoOverLimit('territories')
        return createTerritory(db, { number, type, entranceIds: entrances, congregationId: congregation.id, actorId })
      },
      { lockTimeoutMs: TERRITORY_SAVE_LOCK_TIMEOUT_MS },
    )
    return data<BatchActionData>({
      created: { id: territory.id, number: territory.number },
      nextNumber: await nextNumber(),
    })
  } catch (error) {
    // Answered as data: the selection stays and the page says what to fix.
    const refusal = editorRefusal(error, number)
    if (refusal?.kind === 'number-taken') {
      // The type may be gone too: the number is what the page can say something of.
      const next = await nextNumber().catch(caught => {
        if (caught instanceof NotFoundError) return undefined
        throw caught
      })
      return data<BatchActionData>({ numberError: refusal.message, nextNumber: next }, { status: 409 })
    }
    if (refusal?.kind === 'entrance-taken') {
      return data<BatchActionData>({ formError: refusal.message, taken: refusal.entrances }, { status: 409 })
    }
    if (refusal != null) return data<BatchActionData>({ formError: refusal.message }, { status: 409 })
    if (error instanceof AppError) {
      return data<BatchActionData>({ formError: appErrorToClientMessage(error) }, { status: error.statusCode })
    }
    throw error
  }
}

export default function SplitToolPage({ loaderData }: Route.ComponentProps) {
  const [params] = useSearchParams()
  // Kept above the tool, which starts again for each type: the visit's list survives a change of type.
  const [created, setCreated] = useState<CreatedTerritory[]>([])
  const onCreated = useCallback((territory: CreatedTerritory) => setCreated(list => [territory, ...list]), [])
  const filters = new URLSearchParams()
  for (const key of ['zip', 'access', 'street']) {
    const value = params.get(key)
    if (value) filters.set(key, value)
  }

  return (
    <div>
      <PageTopbar
        className="mb-3 md:mb-0"
        help={<HelpEntryButton slug="batch-territories" />}
        trail={[{ label: m.sidebar_territories(), to: '/territories' }, { label: m.split_tool_heading() }]}
      />
      {loaderData.kind == null ? (
        <NothingInBulk canDraw={loaderData.canDraw} />
      ) : (
        <TerritoryBatchCreator
          help={<HelpEntryButton slug="batch-territories" />}
          key={loaderData.kind}
          kind={loaderData.kind}
          kinds={loaderData.kinds}
          free={loaderData.free}
          withoutPosition={loaderData.withoutPosition}
          suggestedNumber={loaderData.suggestedNumber}
          zips={loaderData.zips}
          filters={filters}
          map={loaderData.map}
          center={loaderData.center}
          created={created}
          onCreated={onCreated}
        />
      )}
    </div>
  )
}

/** Every type is made by zone: there is nothing to make here. */
function NothingInBulk({ canDraw }: { canDraw: boolean }) {
  return (
    <Callout tone="neutral">
      <span className="flex flex-col items-start gap-2">
        {m.territory_zone_batch_none()}
        {canDraw && (
          <Button asChild variant="outline" size="sm">
            <Link to="/territories/territory/new">{m.territory_editor_new_heading()}</Link>
          </Button>
        )}
      </span>
    </Callout>
  )
}
