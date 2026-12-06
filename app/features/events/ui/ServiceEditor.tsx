import { useId } from 'react'
import type { useFetcher } from 'react-router'
import * as m from '~/i18n/paraglide/messages'
import type { RoleOption } from '~/shared/types/role'
import { Checkbox } from '~/shared/ui/checkbox'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { RoleChips } from '~/shared/ui/RoleChips'
import { cn } from '~/shared/utils/utils'
import type { PartEditorMode } from './PartEditor'

export type ServiceData = {
  /** The page id: the old row's id, or -templateItemId for an item with none (the template editor's `roleId`, plan 9c round 4). */
  id?: number
  /** The template item the duty is, posted as `templateItemId` (template editor only). */
  templateItemId?: number
  name: string
  allowedRoleIds: number[]
  /** Whether it may go to a group or a text too (D61). */
  allowsGroup?: boolean
  allowsText?: boolean
}

export interface ServiceEditorProps {
  service: ServiceData | null
  mode: PartEditorMode
  fetcher: ReturnType<typeof useFetcher>
  roles: RoleOption[]
  /** Receives the form element, e.g. to count its changes. */
  formRef?: (form: HTMLFormElement | null) => void
  className?: string
  /** The duties schedule a new service goes into, on its « Modifier le planning » page (a meeting may hold several). */
  scheduleId?: number | null
}

/** The id of the service form, for a submit button placed outside it. */
export const SERVICE_FORM_ID = 'service-edit-form'

/** The title and the scope line of the service editor, wherever it is shown. */
export function serviceEditorCopy(mode: PartEditorMode, isEditing: boolean) {
  const title = !isEditing
    ? m.programs_edit_service_sheet_title_new()
    : mode === 'template'
      ? m.programs_edit_service_section_template()
      : m.programs_edit_service_section_event()
  const description = mode === 'template' ? m.programs_edit_part_scope_template() : m.programs_edit_part_scope_event()
  return { title, description }
}

/** The fields of a service (sound, attendants…), for an event or a template. Remount it to start again. */
export function ServiceEditor({ service, mode, fetcher, roles, formRef, className, scheduleId }: ServiceEditorProps) {
  const rolesLabelId = useId()
  const intent = mode === 'template' ? 'upsert-service-role' : service != null ? 'update-service' : 'add-service'
  const nameField = mode === 'template' ? 'roleName' : 'serviceName'

  return (
    <fetcher.Form id={SERVICE_FORM_ID} ref={formRef} method="post" className={cn('flex flex-col gap-4', className)}>
      <input type="hidden" name="intent" value={intent} />
      {mode === 'template' && service?.templateItemId != null && (
        <input type="hidden" name="templateItemId" value={service.templateItemId} />
      )}
      {mode === 'template' && service?.id != null && <input type="hidden" name="roleId" value={service.id} />}
      {mode === 'event' && service?.id && <input type="hidden" name="serviceItemId" value={service.id} />}
      {mode === 'event' && service == null && scheduleId != null && (
        <input type="hidden" name="scheduleId" value={scheduleId} />
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={nameField}>{m.programs_edit_part_name_label()}</Label>
        <Input id={nameField} name={nameField} defaultValue={service?.name ?? ''} required />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label id={rolesLabelId}>{m.programs_edit_service_allowed_roles_label()}</Label>
        <RoleChips
          roles={roles}
          selectedIds={service?.allowedRoleIds ?? []}
          name="allowedRoleIds"
          defaultLabel={m.programs_edit_publisher_default_chip()}
          labelledBy={rolesLabelId}
        />
      </div>

      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="mb-1.5 p-0 font-medium text-sm">{m.programs_edit_service_holders_label()}</legend>
        {/* An unticked box posts nothing: this says the form asked. */}
        <input type="hidden" name="asksHolders" value="1" />
        <HolderBox
          name="allowsGroup"
          defaultChecked={service?.allowsGroup}
          label={m.programs_edit_service_allows_group()}
          hint={m.programs_edit_service_allows_group_hint()}
        />
        <HolderBox
          name="allowsText"
          defaultChecked={service?.allowsText}
          label={m.programs_edit_service_allows_text()}
          hint={m.programs_edit_service_allows_text_hint()}
        />
      </fieldset>
    </fetcher.Form>
  )
}

function HolderBox({
  name,
  defaultChecked = false,
  label,
  hint,
}: {
  name: 'allowsGroup' | 'allowsText'
  defaultChecked?: boolean
  label: string
  hint: string
}) {
  const id = useId()
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox
        id={id}
        name={name}
        defaultChecked={defaultChecked}
        aria-describedby={`${id}-hint`}
        className="mt-0.5"
      />
      <div className="flex min-w-0 flex-col">
        <Label htmlFor={id} className="font-normal">
          {label}
        </Label>
        <span id={`${id}-hint`} className="text-faint text-xs">
          {hint}
        </span>
      </div>
    </div>
  )
}
