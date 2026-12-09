import { useId } from 'react'
import { MANAGED_ROLE_SLOTS_FIELD } from '~/features/events/model/allowed-roles-write'
import type { resolvePartCapability } from '~/features/events/model/part-capability'
import { partReaderLabel, partSpeakerLabel } from '~/features/events/model/part-labels'
import * as m from '~/i18n/paraglide/messages'
import type { RoleOption } from '~/shared/types/role'
import { Checkbox } from '~/shared/ui/checkbox'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { RoleChips } from '~/shared/ui/RoleChips'
import { cn } from '~/shared/utils/utils'
import type { PartData } from './PartEditor'

/** A group of the editor, separated from the previous one by a hairline. */
export function EditorGroup({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-border flex flex-col gap-3.5 border-t pt-4 first-of-type:border-t-0 first-of-type:pt-0">
      <h3 className="text-faint text-[11px] font-medium tracking-[0.05em] uppercase">{title}</h3>
      {children}
    </section>
  )
}

/** A field of the editor: its label and its control, in a column. */
export function Field({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>{children}</div>
}

/** What the people groups of a part's editor need from the part's kind and the form around them. */
interface PartPeopleProps {
  part: PartData | null
  /** A kind is chosen: its label and external-speaker rule belong to it, so the fields for them are not drawn. */
  hasPreset: boolean
  capability: ReturnType<typeof resolvePartCapability>
  roles: RoleOption[]
  defaultChipLabel: string
}

/** The speaker group of a part: its label, the external-speaker rule and the roles allowed to give it. */
export function PartSpeakerGroup({ part, hasPreset, capability, roles, defaultChipLabel }: PartPeopleProps) {
  const speakerRolesId = useId()
  return (
    <EditorGroup title={partSpeakerLabel({ speakerLabel: capability.speakerLabel, readerLabel: null })}>
      {/* Label and external-speaker rule belong to the kind when one is chosen: editing them here would
          suggest an override the model does not have. The summary above shows what applies. */}
      {!hasPreset && (
        <>
          <Field>
            <Label htmlFor="partSpeakerLabel">{m.programs_part_speaker_label_field()}</Label>
            <Input
              id="partSpeakerLabel"
              name="partSpeakerLabel"
              defaultValue={part?.speakerLabel ?? ''}
              placeholder={m.programs_part_speaker_label_placeholder()}
              maxLength={50}
            />
          </Field>
          <div className="flex items-center gap-2.5">
            <Checkbox
              id="partAllowExternalSpeaker"
              name="partAllowExternalSpeaker"
              defaultChecked={part?.allowExternalSpeaker ?? false}
            />
            <Label htmlFor="partAllowExternalSpeaker" className="font-normal">
              {m.programs_edit_allow_external_speaker()}
            </Label>
          </div>
        </>
      )}
      <Field>
        {/* Declared beside the field: an empty field and an absent one submit the same thing, so the action
            can only tell them apart if whatever draws the field also says it did. */}
        <input type="hidden" name={MANAGED_ROLE_SLOTS_FIELD} value="speaker" />
        <Label id={speakerRolesId}>{m.programs_edit_part_allowed_speaker_label()}</Label>
        <RoleChips
          roles={roles}
          selectedIds={part?.allowedSpeakerRoleIds ?? []}
          name="allowedSpeakerRoleIds"
          defaultLabel={defaultChipLabel}
          labelledBy={speakerRolesId}
        />
        <p className="text-faint text-xs">{m.programs_edit_part_external_speaker_note()}</p>
      </Field>
    </EditorGroup>
  )
}

/** The reader group of a part, drawn only when its kind has a second slot. */
export function PartReaderGroup({ part, hasPreset, capability, roles, defaultChipLabel }: PartPeopleProps) {
  const readerRolesId = useId()
  return (
    <EditorGroup title={partReaderLabel({ speakerLabel: null, readerLabel: capability.readerLabel })}>
      {!hasPreset && (
        <Field>
          <Label htmlFor="partReaderLabel">{m.programs_part_reader_label_field()}</Label>
          <Input
            id="partReaderLabel"
            name="partReaderLabel"
            defaultValue={part?.readerLabel ?? ''}
            placeholder={m.programs_part_reader_label_placeholder()}
            maxLength={50}
          />
        </Field>
      )}
      <Field>
        {/* This whole group disappears when the kind has no second slot, which is exactly when the part's
            stored reader roles must survive untouched. */}
        <input type="hidden" name={MANAGED_ROLE_SLOTS_FIELD} value="reader" />
        <Label id={readerRolesId}>{m.programs_edit_part_allowed_reader_label()}</Label>
        <RoleChips
          roles={roles}
          selectedIds={part?.allowedReaderRoleIds ?? []}
          name="allowedReaderRoleIds"
          defaultLabel={defaultChipLabel}
          labelledBy={readerRolesId}
        />
      </Field>
    </EditorGroup>
  )
}
