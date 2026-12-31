import { FormSection } from '@unitae/ui'
import { DoorOpen, Plus, Store, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { BuildingEntrance } from '~/database/generated/client'
import { type SurveyedKind, surveyedEntranceName } from '~/features/territories/model/entrance-kind.type'
import { ShopKind, shopKindLabels } from '~/features/territories/model/shop-kind.type'
import { kindName } from '~/features/territories/model/territory-kind.type'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Textarea } from '~/shared/ui/textarea'

export function DeleteEntranceButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={onClick}
      className="-ml-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
    >
      <Trash2 />
      {m.prospection_entrance_delete_title()}
    </Button>
  )
}

export function NotesLabel({ htmlFor }: { htmlFor: string }) {
  return (
    <Label htmlFor={htmlFor}>
      {m.prospection_entrance_notes_label()}
      <span className="font-normal text-faint">· {m.prospection_entrance_notes_visibility()}</span>
    </Label>
  )
}

interface CommerceSectionProps {
  /** Pairs this shop's fields with the loaded ones when counting changes. */
  entryKey: string
  entrance: BuildingEntrance | undefined
  onDelete: () => void
}

/** One shop: its category names the section, since a shop has no name of its own in the database. */
export function CommerceSection({ entryKey, entrance, onDelete }: CommerceSectionProps) {
  const [kind, setKind] = useState(entrance?.shopKind ?? '')
  const labels = shopKindLabels()
  const notesId = `commerce-notes-${entryKey}`

  return (
    <FormSection
      kicker={
        <>
          <Store aria-hidden="true" />
          {m.entrance_kind_commerce()}
        </>
      }
      title={labels[kind as ShopKind] ?? m.entrance_kind_commerce()}
      actions={<DeleteEntranceButton onClick={onDelete} />}
    >
      <input type="hidden" name="commerce-key" value={entryKey} />
      <div className="flex flex-col gap-1.5">
        <Label>{m.prospection_entrance_commerce_category()}</Label>
        <Select name="shopkinds" value={kind} onValueChange={setKind}>
          <SelectTrigger className="w-full" aria-label={m.prospection_entrance_commerce_category()}>
            <SelectValue placeholder={m.prospection_entrance_commerce_select()} />
          </SelectTrigger>
          <SelectContent>
            {Object.values(ShopKind).map(value => (
              <SelectItem key={value} value={value}>
                {labels[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="col-span-full flex flex-col gap-1.5">
        <NotesLabel htmlFor={notesId} />
        <Textarea
          id={notesId}
          name="commerce-notes"
          rows={2}
          placeholder={m.building_commerce_notes_placeholder()}
          defaultValue={entrance?.notes ?? ''}
        />
      </div>
    </FormSection>
  )
}

/** The entrance of a type of the congregation: its presence is the whole record. */
export function OwnEntranceSection({ kind, onDelete }: { kind: SurveyedKind; onDelete: () => void }) {
  return (
    <FormSection
      kicker={
        <>
          <DoorOpen aria-hidden="true" />
          {kindName(kind)}
        </>
      }
      title={surveyedEntranceName(kind)}
      actions={<DeleteEntranceButton onClick={onDelete} />}
    >
      <input type="hidden" name="own-kinds" value={kind.key} />
      <p className="col-span-full text-muted-foreground text-sm">
        {m.prospection_entrance_own_description({ type: kindName(kind) })}
      </p>
    </FormSection>
  )
}

/** What can be added: homes, a business, or the entrance of a type of the congregation. */
export interface AddableEntrance {
  value: string
  label: string
  add: () => void
}

export function AddEntranceSection({ options }: { options: AddableEntrance[] }) {
  return (
    <FormSection title={m.building_section_add_title()} description={m.building_section_add_description()}>
      <Select value="" onValueChange={value => options.find(option => option.value === value)?.add()}>
        <SelectTrigger className="w-full" aria-label={m.building_section_add_title()}>
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <Plus className="size-4" aria-hidden="true" />
            <SelectValue placeholder={m.prospection_edit_prospection_add_entrance()} />
          </span>
        </SelectTrigger>
        <SelectContent>
          {options.map(option => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormSection>
  )
}
