import { Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { data, redirect, useFetcher, useSearchParams } from 'react-router'
import { isSystemTemplate, kindHabit, type ProgrammeTemplateCounts, programmeTemplate } from '~/features/events'
import {
  canChangeEventsOfKind,
  canEditKindSettings,
  getTemplates,
  kindHabits,
  responsibleKindIds,
} from '~/features/events/index.server'
import { setProgrammeShowsAttendance } from '~/features/settings/server/programme-attendance-setting.server'
import { getTypePanel } from '~/features/settings/server/type-panel.queries'
import { NewTemplateDialog } from '~/features/settings/ui/NewTemplateDialog'
import { SettingsHeader } from '~/features/settings/ui/SettingsHeader'
import { BuiltInTemplates, type TemplateRow, TemplateTable } from '~/features/settings/ui/TemplateList'
import { TypePanel } from '~/features/settings/ui/TypePanel'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { getBoolSetting } from '~/shared/domain/settings.server'
import { CongregationSettingKey } from '~/shared/types/congregation-setting-key'
import { Permission } from '~/shared/types/permission'
import { Button } from '~/shared/ui/button'
import { useMediaQuery } from '~/shared/ui/hooks/use-media-query'
import { useUnsavedChanges } from '~/shared/ui/hooks/use-unsaved-changes'
import { SettingRow } from '~/shared/ui/SettingRow'
import { Switch } from '~/shared/ui/switch'
import { DiscardChangesDialog } from '~/shared/ui/UnsavedChangesDialog'
import { dayOf } from '~/shared/utils/calendar-day'
import { okWithToast, redirectWithToast } from '../_toast.server'
import { handleTemplateAction } from './_template-action.server'
import type { Route } from './+types/list'

export const meta: Route.MetaFunction = () => [{ title: m.settings_templates_meta_title() }]

/** A kind's parts and services: those of the schedule templates it uses. */
function countsOf(template: ProgrammeTemplateCounts) {
  const counted = programmeTemplate(template)
  return { parts: counted?.parts ?? 0, services: counted?.services ?? 0 }
}

export function loader({ request, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const isManager = permissions.has(Permission.CanManageProgramTemplates)
  const can = (permission: Permission) => permissions.has(permission)
  const userId = context.get(currentAccountContext).id

  return withScopeFromContext(context, async (db, congregationId) => {
    // The templates' managers every kind; a kind's own responsible, theirs alone (D70). A schedule template's
    // responsible fills its schedules on the meetings, nothing here (6a-1c).
    const own = isManager ? null : await responsibleKindIds(db, userId, congregationId)
    if (own != null && own.length === 0) throw redirect('/settings')

    const today = dayOf(new Date(), context.get(congregationContext).timezone)
    const all = await getTemplates(db, congregationId)
    const habits = await kindHabits(
      db,
      all.map(template => template.id),
      { congregationId, today },
    )
    const rows: TemplateRow[] = all
      .filter(template => own == null || own.includes(template.id))
      .map(template => ({
        id: template.id,
        key: template.key,
        name: template.name,
        color: template.color,
        // Its day and hours are its repetitions' (D77).
        habit: habits.get(template.id) ?? kindHabit([], today),
        wholeDays: template.wholeDays,
        durationDays: template.durationDays,
        // What its schedule templates hold (6b-0).
        ...countsOf(template),
        responsible: template.responsibleRole,
      }))
    // The type open in the side panel (`?type=`, 6b-2b): its fields and the schedule templates it uses.
    const open = Number(new URL(request.url).searchParams.get('type'))
    const panel =
      Number.isInteger(open) && rows.some(row => row.id === open) ? await getTypePanel(db, open, congregationId) : null
    // Who answers for the type is the managers' to set: a kind's responsible gets no roles to pick from.
    const type = panel == null || isManager ? panel : { ...panel, roles: [], storedRole: null }
    return {
      type,
      // « Récurrences » in its panel: when it takes place, and the way to them for whoever may see them (D56).
      habit: rows.find(row => row.id === panel?.id)?.habit ?? kindHabit([], today),
      seesRepetitions: panel != null && (await canChangeEventsOfKind(db, can, userId, panel.id, congregationId)),
      templates: rows.filter(row => !isSystemTemplate(row.key)),
      builtIn: isManager ? rows.filter(row => isSystemTemplate(row.key)) : [],
      isManager,
      // The congregation's choice, the template managers'.
      showsAttendance: isManager
        ? await getBoolSetting(db, CongregationSettingKey.ProgrammeShowsAttendance, congregationId)
        : null,
    }
  })
}

/**
 * « Afficher l’assistance sur le programme », applied at once, the templates' managers'; and the intents of the type open
 * in the side panel, named by `typeId` (6b-2b), the managers' for every kind and a kind's own responsible's for theirs
 * (D70), told in the panel when refused.
 */
export async function action({ request, context }: Route.ActionArgs) {
  const isManager = context.get(permissionsContext).has(Permission.CanManageProgramTemplates)
  const formData = await request.formData()
  // A kind's own responsible acts on their kinds alone (D70), checked against the type named.
  if (formData.has('typeId')) return typeAction(request, context, formData, isManager)
  if (!isManager) throw redirect('/settings')
  if (formData.get('intent') !== 'programme-attendance') return { ok: false as const }
  const on = formData.get('on') === 'true'
  const { id: actorId } = context.get(currentAccountContext)
  await withScopeFromContext(context, (db, congregationId) =>
    setProgrammeShowsAttendance(db, congregationId, actorId, on),
  )
  return { ok: true as const }
}

async function typeAction(
  request: Request,
  context: Route.ActionArgs['context'],
  formData: FormData,
  isManager: boolean,
) {
  const typeId = Number(formData.get('typeId'))
  if (!Number.isInteger(typeId) || typeId <= 0) throw redirect('/settings/templates')
  const { id } = context.get(currentAccountContext)
  const { timezone: timeZone } = context.get(congregationContext)
  const can = (permission: Permission) => context.get(permissionsContext).has(permission)
  const result = await withScopeFromContext(
    context,
    async (db, congregationId) => {
      if (!(await canEditKindSettings(db, can, id, typeId, congregationId))) {
        // Someone who edits kinds here (another, or one taken from them meanwhile) is told in the open panel.
        if ((await responsibleKindIds(db, id, congregationId)).length === 0) throw redirect('/settings')
        return { kind: 'refused', response: data(refusal(m.settings_template_not_yours()), { status: 403 }) } as const
      }
      // A kind's own responsible (canEditKindSettings above) acts as a non-manager: never its attendance, its own
      // responsible, duplicating or deleting it.
      return handleTemplateAction(db, typeId, formData, {
        id,
        congregationId,
        isManager,
        managesPrograms: can(Permission.CanManagePrograms),
        timeZone,
      })
      // Deleting a type takes every event of it: more than a transaction's usual five seconds may hold.
    },
    { timeout: 30_000 },
  )
  if (result == null) throw redirect('/settings/templates')
  if (result.kind === 'refused') return result.response
  if (result.kind === 'moved') return redirectWithToast(request, result.to, result.message)
  return okWithToast(request, result.message)
}

export default function TemplateListPage({ loaderData }: Route.ComponentProps) {
  const { type, habit, seesRepetitions, templates, builtIn, isManager, showsAttendance } = loaderData
  const [creating, setCreating] = useState(false)
  // The open type, docked beside the list from 1280 px, a sheet below; leaving it with changes not saved asks first.
  const docked = useMediaQuery('(min-width: 1280px)') === true
  const [, setParams] = useSearchParams()
  const { blocker, setDirty } = useUnsavedChanges('type')
  const close = () =>
    setParams(params => {
      params.delete('type')
      return params
    })
  // The panel closed: focus goes back to its type's row, or to the list's first row for a type deleted from it.
  const shown = useRef<number | null>(null)
  useEffect(() => {
    const was = shown.current
    shown.current = type?.id ?? null
    if (was == null || type != null) return
    const row = document.querySelector<HTMLElement>(`[data-row-primary][href="/settings/templates?type=${was}"]`)
    ;(row ?? document.querySelector<HTMLElement>('[data-row-primary]'))?.focus()
  }, [type])
  const panel = type && (
    <TypePanel
      type={type}
      habit={habit}
      seesRepetitions={seesRepetitions}
      manager={isManager}
      docked={docked}
      onClose={close}
      onDirtyChange={setDirty}
    />
  )
  const attendanceFetcher = useFetcher()
  // Shown as asked while the change is on its way.
  const pendingOn = attendanceFetcher.formData?.get('on')
  const attendanceOn = pendingOn != null ? pendingOn === 'true' : showsAttendance === true

  return (
    <div className="flex flex-col">
      <SettingsHeader
        title={m.settings_entry_templates()}
        subtitle={isManager ? m.settings_templates_subtitle() : m.settings_templates_subtitle_responsible()}
        actions={
          isManager && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              {m.settings_templates_new_button()}
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-6">
        {templates.length === 0 ? (
          <p className="rounded-lg border bg-card px-4.5 py-6 text-center text-muted-foreground text-sm">
            {m.settings_templates_empty()}
          </p>
        ) : (
          <div className="flex flex-wrap items-start gap-6">
            {/* Beside the docked panel the table keeps its name and when columns. */}
            <div className="min-w-0 flex-[3_1_480px]">
              <TemplateTable rows={templates} selectedId={type?.id ?? null} compact={docked && type != null} />
            </div>
            {docked && panel}
          </div>
        )}
        <BuiltInTemplates rows={builtIn} selectedId={type?.id ?? null} compact={docked && type != null} />
        {showsAttendance != null && (
          <div className="overflow-hidden rounded-lg border bg-card">
            <SettingRow
              title={m.settings_programme_attendance()}
              description={m.settings_programme_attendance_description()}
              htmlFor="programme-attendance"
            >
              <Switch
                id="programme-attendance"
                checked={attendanceOn}
                onCheckedChange={on =>
                  attendanceFetcher.submit({ intent: 'programme-attendance', on: String(on) }, { method: 'post' })
                }
              />
            </SettingRow>
          </div>
        )}
      </div>
      {!docked && panel}
      {/* Another type, the panel closed or another page: the changes go, the page may stay. */}
      <DiscardChangesDialog
        open={blocker.state === 'blocked'}
        onStay={() => blocker.reset?.()}
        onDiscard={() => blocker.proceed?.()}
        description={m.common_discard_changes_description()}
        discardLabel={m.common_discard_changes_confirm()}
      />
      {isManager && <NewTemplateDialog open={creating} onOpenChange={setCreating} />}
    </div>
  )
}

export { RouteErrorBoundary as ErrorBoundary } from '~/shared/ui/RouteErrorBoundary'

const refusal = (message: string) => ({ status: 'error', error: { '': [message] } })
