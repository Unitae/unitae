import { SidePanel } from '@unitae/ui'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { redirect, useFetcher } from 'react-router'
import { HelpEntryButton } from '~/features/help'
import { territoriesOf, typeRemovalLines } from '~/features/settings/model/territory-type-lines'
import { getPhoneTerritoryActive } from '~/features/settings/server/territory-settings.queries'
import { ConfirmDialog } from '~/features/settings/ui/ConfirmDialog'
import { SettingsHeader } from '~/features/settings/ui/SettingsHeader'
import { type EditedType, TerritoryTypeForm, type TypeErrors } from '~/features/settings/ui/TerritoryTypeForm'
import { type TerritoryTypeRow, TerritoryTypeTable } from '~/features/settings/ui/TerritoryTypeTable'
import { TerritoryKindKey } from '~/features/territories'
import { kindName, listTerritoryKindsWithRoles, surveyedEntranceName } from '~/features/territories/index.server'
import * as m from '~/i18n/paraglide/messages'
import { permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { listRoles } from '~/shared/domain/roles.server'
import { getMapTiles } from '~/shared/infra/map-tiles.server'
import { Permission } from '~/shared/types/permission'
import { getRoleDisplayName, type RoleOption } from '~/shared/types/role'
import { Button } from '~/shared/ui/button'
import { useCloseOnSave } from '~/shared/ui/hooks/use-close-on-save'
import { useSideEditor } from '~/shared/ui/hooks/use-side-editor'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '~/shared/ui/sheet'
import { DiscardChangesDialog } from '~/shared/ui/UnsavedChangesDialog'
import { changeTerritoryType } from './_territory-types-action.server'
import type { Route } from './+types/territory-types'

export const meta: Route.MetaFunction = () => [{ title: m.settings_territory_types_meta_title() }]

// Opening, closing or swapping the « ? » article changes only `?help=`: the page keeps its data.
export { skipRevalidationForHelpPanel as shouldRevalidate } from '~/features/help'

const FORM_ID = 'territory-type-form'

export function loader({ context }: Route.LoaderArgs) {
  if (!context.get(permissionsContext).has(Permission.CanConfigureTerritorySettings)) throw redirect('/settings')

  return withScopeFromContext(context, async (db, congregationId) => {
    const kinds = await listTerritoryKindsWithRoles(db, congregationId)
    const roles = await listRoles(db, congregationId)
    return {
      hasMapTiles: getMapTiles() != null,
      phoneActive: await getPhoneTerritoryActive(db, congregationId),
      roles: roles.map(({ id, key, name, isBuiltIn }) => ({ id, key, name, isBuiltIn })),
      types: kinds.map(({ durationDays, entranceName, ...kind }) => ({
        ...kind,
        name: kindName(kind),
        days: durationDays,
        entrance: kind.isSurveyed ? surveyedEntranceName({ ...kind, entranceName }) : '',
      })),
    }
  })
}

export async function action({ request, context }: Route.ActionArgs) {
  if (!context.get(permissionsContext).has(Permission.CanConfigureTerritorySettings)) throw redirect('/settings')
  return changeTerritoryType(request, context)
}

const rolesText = (roles: RoleOption[], ids: number[]) =>
  ids.length === 0
    ? m.settings_territories_kind_roles_default()
    : roles
        .filter(role => ids.includes(role.id))
        .map(getRoleDisplayName)
        .join(', ')

export default function TerritoryTypesPage({ loaderData }: Route.ComponentProps) {
  const { types, roles, hasMapTiles, phoneActive } = loaderData
  const fetcher = useFetcher<typeof action>()
  const [removing, setRemoving] = useState(false)
  const panel = useSideEditor<'type'>(target => target.id == null || types.some(type => type.id === target.id))
  const type: ((typeof types)[number] & EditedType) | null = types.find(each => each.id === panel.target?.id) ?? null
  const open = panel.target != null
  useCloseOnSave(fetcher, panel.close)

  // What a refusal says belongs to the type it was about: another one opens clean.
  const subject = panel.target == null ? null : String(panel.target.id ?? 'new')
  const [sent, setSent] = useState<string | null>(null)
  const refused = fetcher.state === 'idle' && sent === subject && fetcher.data != null && !fetcher.data.ok
  const errors: TypeErrors = refused && fetcher.data != null && !fetcher.data.ok ? fetcher.data.errors : {}

  const toRow = ({ id, key, name, letter, mode, days, allowedRoleIds }: (typeof types)[number]): TerritoryTypeRow => ({
    id,
    name,
    letter,
    mode,
    days,
    roles: rolesText(roles, allowedRoleIds),
    off: key === TerritoryKindKey.Phone && !phoneActive,
  })
  const table = {
    selectedId: type?.id ?? null,
    onSelect: (row: TerritoryTypeRow, trigger: HTMLElement) => panel.request({ kind: 'type', id: row.id, trigger }),
  }
  const own = types.filter(each => !each.isBuiltIn)
  const create = (trigger: HTMLElement) => panel.request({ kind: 'type', id: null, trigger })

  const title = type?.name ?? m.settings_territory_types_new_title()
  const description =
    type == null
      ? m.settings_territory_types_new_subtitle()
      : type.isBuiltIn
        ? m.settings_territory_types_built_in()
        : m.settings_territory_types_territories({ count: territoriesOf(type) })
  const form = open && (
    // Told here which type is being sent: the answer comes back once the panel may show another.
    <div onSubmitCapture={() => setSent(subject)}>
      <TerritoryTypeForm
        key={subject}
        type={type}
        roles={roles}
        hasMapTiles={hasMapTiles}
        phoneActive={phoneActive}
        errors={errors}
        fetcher={fetcher}
        id={FORM_ID}
        formRef={panel.formRef}
      />
    </div>
  )
  const footer = (
    <>
      {type != null && !type.isBuiltIn && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="mr-auto text-destructive hover:text-destructive"
          aria-label={m.settings_territory_types_remove()}
          title={m.settings_territory_types_remove()}
          onClick={() => setRemoving(true)}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      )}
      <Button type="button" variant="ghost" onClick={panel.close}>
        {m.common_cancel()}
      </Button>
      <SubmitButton form={FORM_ID} disabled={fetcher.state !== 'idle'}>
        {type == null ? m.settings_territory_types_create() : m.common_save()}
      </SubmitButton>
    </>
  )

  return (
    <div className="flex flex-col">
      <SettingsHeader
        title={m.settings_entry_territory_types()}
        subtitle={m.settings_territory_types_subtitle()}
        help={<HelpEntryButton slug="territory-types" />}
        actions={
          <Button size="sm" onClick={event => create(event.currentTarget)}>
            <Plus aria-hidden="true" />
            {m.settings_territory_types_new()}
          </Button>
        }
      />
      <div className="flex flex-wrap items-start gap-6">
        {/* The `list` container: beside the docked panel the tables drop to their docked columns. */}
        <div className="@container/list flex min-w-0 flex-[3_1_480px] flex-col gap-7">
          <Group title={m.settings_territory_types_group_base()} hint={m.settings_territory_types_group_base_hint()}>
            <TerritoryTypeTable
              label={m.settings_territory_types_group_base()}
              rows={types.filter(each => each.isBuiltIn).map(toRow)}
              {...table}
            />
          </Group>
          <Group
            title={m.settings_territory_types_group_own()}
            hint={
              own.length > 0
                ? m.settings_territory_types_group_own_hint()
                : m.settings_territory_types_group_own_empty()
            }
          >
            {own.length > 0 ? (
              <TerritoryTypeTable label={m.settings_territory_types_group_own()} rows={own.map(toRow)} {...table} />
            ) : (
              <Button variant="outline" size="sm" className="self-start" onClick={event => create(event.currentTarget)}>
                <Plus aria-hidden="true" />
                {m.settings_territory_types_new()}
              </Button>
            )}
          </Group>
        </div>
        {panel.docked && open && (
          <SidePanel
            key={subject}
            title={title}
            description={description}
            closeLabel={m.common_close()}
            onClose={() => panel.request(null)}
            returnFocus={panel.target?.trigger}
            footer={footer}
          >
            {form}
          </SidePanel>
        )}
      </div>

      {!panel.docked && (
        <Sheet open={open} onOpenChange={next => !next && panel.close()}>
          <SheetContent className="sm:max-w-md">
            <SheetHeader>
              <SheetTitle>{title}</SheetTitle>
              <SheetDescription>{description}</SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto px-4 pb-4">{form}</div>
            <SheetFooter className="flex-row justify-end border-border border-t">{footer}</SheetFooter>
          </SheetContent>
        </Sheet>
      )}

      <DiscardChangesDialog
        {...panel.discard}
        description={m.common_discard_changes_description()}
        discardLabel={m.common_discard_changes_confirm()}
      />
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={m.settings_territory_types_remove_title({ name: type?.name ?? '' })}
        description={
          type != null && (
            <span className="flex flex-col gap-2 text-left">
              {typeRemovalLines(type).map(line => (
                <span key={line}>{line}</span>
              ))}
            </span>
          )
        }
        confirmLabel={m.common_delete()}
        destructive
        onConfirm={() => {
          if (type == null) return
          setSent(subject)
          fetcher.submit({ intent: 'remove', key: type.key }, { method: 'post' })
        }}
      />
    </div>
  )
}

function Group({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <div>
        <h2 className="font-semibold text-base">{title}</h2>
        <p className="text-faint text-sm">{hint}</p>
      </div>
      {children}
    </section>
  )
}

export { RouteErrorBoundary as ErrorBoundary } from '~/shared/ui/RouteErrorBoundary'
